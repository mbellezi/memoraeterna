"""JSONL bridge for the bundled CPython/Docling runtime.

This file contains transport code only. Domain and application rules remain in TypeScript.
"""

from __future__ import annotations

import hashlib
import json
import mimetypes
import sys
import time
import uuid
from pathlib import Path
from typing import Any, Callable

from docling.datamodel.base_models import InputFormat, ItemAndImageEnrichmentElement
from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions
from docling.document_converter import DocumentConverter, ImageFormatOption, PdfFormatOption
from docling.models.base_model import BaseItemAndImageEnrichmentModel
from docling.pipeline.standard_pdf_pipeline import StandardPdfPipeline
from docling_core.types.doc import (
    DocItemLabel,
    DoclingDocument,
    NodeItem,
    PictureItem,
    TableItem,
    TextItem,
)

PROTOCOL_VERSION = 3

EPUB_MIME_TYPE = "application/epub+zip"


def _register_mime_types() -> None:
    """Makes docling-core accept an EPUB's origin on any system.

    docling-core validates `DocumentOrigin.mimetype` against Python's `mimetypes` table plus a short
    list of its own, and Docling's EPUB backend gives every EPUB `application/epub+zip`. Python's
    built-in table has no EPUB entry: it comes only from the system's MIME file (macOS
    /etc/apache2/mime.types, Linux /etc/mime.types when a package installs it, the registry on
    Windows). Without it every EPUB fails. The entry is added only when the system's table lacks the
    type, so a system that has it keeps its table unchanged.
    """
    if not mimetypes.inited:
        mimetypes.init()  # the system's table, read now as the first lookup would read it
    if EPUB_MIME_TYPE not in mimetypes.types_map.values():
        mimetypes.add_type(EPUB_MIME_TYPE, ".epub")


_register_mime_types()

# RapidOCR on onnxruntime runs the bundled PP-OCRv6 detector and recognizer, which read Portuguese
# accents (Docling's automatic choice fell back to the PyTorch PP-OCRv4 Chinese set, which drops
# them). The text-line direction classifier stays off: it turned upright lines into noise.
OCR_ENGINE = "rapidocr-3.9.1/onnxruntime/PP-OCRv6"


def _pipeline_options(classify_pictures: bool = False) -> PdfPipelineOptions:
    return PdfPipelineOptions(
        ocr_options=RapidOcrOptions(backend="onnxruntime", use_cls=False),
        # The bundled DocumentFigureClassifier tells a diagram from a logo before a crop is kept.
        do_picture_classification=classify_pictures,
    )


# A display formula Docling cannot decode keeps this mark as its text until the desktop reads its
# crop through the OCR route and puts the LaTeX in its place (or Docling's undecoded comment back).
FORMULA_TOKEN_PREFIX = "MEMORA-FORMULA-"


class FormulaImageExport(BaseItemAndImageEnrichmentModel):
    """Saves the crop of every display formula, one element at a time, and marks its text.

    Docling hands each enrichment model the element already cropped from its page, so no page image
    is kept for the whole document. Crops past `limit` are left undecoded.
    """

    elements_batch_size = 8
    images_scale = 200 / 72  # 200 dpi, the resolution the OCR bench read (docs/spikes)
    expansion_factor = 0.04

    def __init__(self, directory: Path, limit: int, keep: bool = False) -> None:
        self.directory = directory
        self.limit = limit
        # Kept crops get an asset id the markdown links after the formula (`_CROP_LINKS`).
        self.keep = keep
        self.records: list[dict[str, Any]] = []
        self.skipped = 0

    def is_processable(self, doc: DoclingDocument, element: NodeItem) -> bool:
        return isinstance(element, TextItem) and element.label == DocItemLabel.FORMULA

    def __call__(self, doc: DoclingDocument, element_batch: Any) -> Any:
        for element in element_batch:
            assert isinstance(element, ItemAndImageEnrichmentElement)
            item = element.item
            if element.image is None or len(self.records) >= self.limit:
                self.skipped += 1
                yield item
                continue
            index = len(self.records)
            path = self.directory / f"formula-{index:05d}.png"
            element.image.convert("RGB").save(path, "PNG")
            token = f"{FORMULA_TOKEN_PREFIX}{index:05d}"
            assert isinstance(item, TextItem)
            # `orig` keeps the PDF's own text of the formula, which an unread formula's block shows.
            original = item.orig or ""
            item.text = token
            record: dict[str, Any] = {
                "index": index,
                "token": token,
                "originalText": original,
                "pageNumber": item.prov[0].page_no if item.prov else None,
                "imagePath": str(path),
                "width": element.image.width,
                "height": element.image.height,
            }
            if self.keep:
                record["assetId"] = str(uuid.uuid4())
                _CROP_LINKS[item.self_ref] = (record["assetId"], True)
            self.records.append(record)
            yield item


# The crops kept for the markdown, by the element's `self_ref`: (asset id, shown as the "original"
# of the text before it). Filled by the enrichment models of one conversion, read by `_markdown`.
_CROP_LINKS: dict[str, tuple[str, bool]] = {}


class ElementImageExport(BaseItemAndImageEnrichmentModel):
    """Saves the crop of every picture and table worth keeping, one element at a time.

    Runs after Docling's picture classifier, so a picture classed as decoration (a logo, an icon, a
    signature, a stamp, a code) or smaller than `min_side` points on both sides is left out, as are
    crops past `limit`. Each kept crop gets an asset id that the markdown links where the picture
    is (`![](memora-asset:<id>)`), or right after the table (`"original"`).
    """

    elements_batch_size = 8
    expansion_factor = 0.02

    def __init__(
        self,
        directory: Path,
        limit: int,
        min_side: float,
        skip_classes: set[str],
        images_scale: float,
    ) -> None:
        self.directory = directory
        self.limit = limit
        self.min_side = min_side
        self.skip_classes = skip_classes
        self.images_scale = images_scale
        self.records: list[dict[str, Any]] = []
        self.skipped = 0
        self.ignored = 0

    def is_processable(self, doc: DoclingDocument, element: NodeItem) -> bool:
        return isinstance(element, (PictureItem, TableItem))

    def __call__(self, doc: DoclingDocument, element_batch: Any) -> Any:
        for element in element_batch:
            assert isinstance(element, ItemAndImageEnrichmentElement)
            item = element.item
            kind = "table" if isinstance(item, TableItem) else "picture"
            label = _top_class(item) if isinstance(item, PictureItem) else None
            bbox = item.prov[0].bbox if item.prov else None
            if (label is not None and label in self.skip_classes) or (
                bbox is not None and max(bbox.width, bbox.height) < self.min_side
            ):
                self.ignored += 1
                yield item
                continue
            if element.image is None or len(self.records) >= self.limit:
                self.skipped += 1
                yield item
                continue
            index = len(self.records)
            path = self.directory / f"{kind}-{index:05d}.png"
            element.image.convert("RGB").save(path, "PNG", optimize=True)
            asset_id = str(uuid.uuid4())
            caption = item.caption_text(doc) if hasattr(item, "caption_text") else ""
            self.records.append(
                {
                    "index": index,
                    "assetId": asset_id,
                    "kind": kind,
                    "label": label,
                    "caption": (caption or "")[:1000],
                    "text": _picture_text(doc, item) if kind == "picture" else "",
                    "pageNumber": item.prov[0].page_no if item.prov else None,
                    "imagePath": str(path),
                    "width": element.image.width,
                    "height": element.image.height,
                }
            )
            _CROP_LINKS[item.self_ref] = (asset_id, kind == "table")
            yield item


# The most text kept from inside one picture (its labels, axes, legend), in characters.
PICTURE_TEXT_MAX_CHARS = 2000


def _picture_text(doc: DoclingDocument, item: PictureItem) -> str:
    """The text Docling read inside a picture (its children), the caption left out.

    Each distinct piece once, in reading order, one per line; the markdown never writes them, so
    this is the only place they survive.
    """
    captions = {ref.cref for ref in getattr(item, "captions", [])}
    seen: set[str] = set()
    pieces: list[str] = []
    stack = list(reversed(item.children))
    visited = 0
    while stack and visited < 2000:
        visited += 1
        ref = stack.pop()
        if ref.cref in captions:
            continue
        child = ref.resolve(doc)
        text = getattr(child, "text", None)
        if isinstance(text, str):
            piece = " ".join(text.split())
            if piece and piece not in seen:
                seen.add(piece)
                pieces.append(piece)
        stack.extend(reversed(getattr(child, "children", []) or []))
    return "\n".join(pieces)[:PICTURE_TEXT_MAX_CHARS]


def _top_class(item: PictureItem) -> str | None:
    """The picture classifier's first class for a picture, or None when it did not run."""
    meta = getattr(item, "meta", None)
    classification = getattr(meta, "classification", None) if meta is not None else None
    predictions = getattr(classification, "predictions", None) if classification else None
    if not predictions:
        return None
    return str(predictions[0].class_name)


def _formula_export(options: Any) -> FormulaImageExport | None:
    """The formula crops the request asked for: `options.formulaImages = {directory, limit, keep?}`."""
    request = options.get("formulaImages") if isinstance(options, dict) else None
    if not isinstance(request, dict):
        return None
    directory = Path(str(request.get("directory", "")))
    limit = request.get("limit")
    keep = request.get("keep", False)
    if not directory.is_absolute() or not directory.is_dir():
        raise ValueError("invalid_formula_image_directory")
    if not isinstance(limit, int) or limit < 1:
        raise ValueError("invalid_formula_image_limit")
    if not isinstance(keep, bool):
        raise ValueError("invalid_formula_image_keep")
    return FormulaImageExport(directory, limit, keep)


def _element_export(options: Any) -> ElementImageExport | None:
    """The picture and table crops the request asked for: `options.elementImages`."""
    request = options.get("elementImages") if isinstance(options, dict) else None
    if not isinstance(request, dict):
        return None
    directory = Path(str(request.get("directory", "")))
    limit = request.get("limit")
    min_side = request.get("minSidePoints")
    skip = request.get("skipClasses")
    scale = request.get("imagesScale")
    if not directory.is_absolute() or not directory.is_dir():
        raise ValueError("invalid_element_image_directory")
    if not isinstance(limit, int) or limit < 1:
        raise ValueError("invalid_element_image_limit")
    if not isinstance(min_side, (int, float)) or min_side < 0:
        raise ValueError("invalid_element_image_min_side")
    if not isinstance(skip, list) or not all(isinstance(name, str) for name in skip):
        raise ValueError("invalid_element_image_skip_classes")
    if not isinstance(scale, (int, float)) or not 0.5 <= scale <= 4:
        raise ValueError("invalid_element_image_scale")
    return ElementImageExport(directory, limit, float(min_side), set(skip), float(scale))


def _pipeline_class(
    formulas: FormulaImageExport | None, elements: ElementImageExport | None = None
) -> type[StandardPdfPipeline]:
    extra = [model for model in (formulas, elements) if model is not None]
    if not extra:
        return ProgressPdfPipeline

    class CropPipeline(ProgressPdfPipeline):
        def __init__(self, pipeline_options: Any) -> None:
            super().__init__(pipeline_options)
            # After Docling's own enrichment, so the picture classifier has already run.
            self.enrichment_pipe = [*self.enrichment_pipe, *extra]
            self.keep_backend = True

    return CropPipeline

ProgressReporter = Callable[[str, float, int | None, int | None], None]
_progress_reporter: ProgressReporter | None = None


def _report_progress(
    stage: str,
    progress: float,
    completed_pages: int | None = None,
    total_pages: int | None = None,
) -> None:
    if _progress_reporter is not None:
        _progress_reporter(stage, progress, completed_pages, total_pages)


class _ProgressOutputQueue:
    """Observe completed pages while preserving Docling's original output queue."""

    def __init__(self, delegate: Any, total_pages: int) -> None:
        self._delegate = delegate
        self._total_pages = total_pages
        self._completed_page_numbers: set[int] = set()

    def get_batch(self, size: int, timeout: float | None = None) -> list[Any]:
        batch = self._delegate.get_batch(size, timeout)
        for item in batch:
            page_no = getattr(item, "page_no", None)
            if isinstance(page_no, int) and page_no > 0:
                self._completed_page_numbers.add(page_no)
        if batch:
            completed = min(len(self._completed_page_numbers), self._total_pages)
            fraction = completed / self._total_pages
            _report_progress(
                "processing_pages",
                0.1 + (0.8 * fraction),
                completed,
                self._total_pages,
            )
        return batch

    def close(self) -> None:
        self._delegate.close()

    @property
    def closed(self) -> bool:
        return bool(self._delegate.closed)


class ProgressPdfPipeline(StandardPdfPipeline):
    """Standard threaded PDF pipeline with non-invasive page completion events."""

    def __init__(self, pipeline_options: Any) -> None:
        self._progress_total_pages = 0
        super().__init__(pipeline_options)

    def _build_document(self, conv_res: Any) -> Any:
        self._progress_total_pages = len(self._get_expected_page_nos(conv_res))
        if self._progress_total_pages > 0:
            _report_progress(
                "processing_pages",
                0.1,
                0,
                self._progress_total_pages,
            )
        return super()._build_document(conv_res)

    def _create_run_ctx(self) -> Any:
        context = super()._create_run_ctx()
        if self._progress_total_pages > 0:
            context.output_queue = _ProgressOutputQueue(
                context.output_queue,
                self._progress_total_pages,
            )
        return context


def _crop_link(asset_id: str, original: bool) -> str:
    return f'![](memora-asset:{asset_id} "original")' if original else f"![](memora-asset:{asset_id})"


def _markdown(document: DoclingDocument) -> str:
    """Docling's markdown, with the kept crops linked and no picture classes written as text.

    A kept picture's link takes the place of its `<!-- image -->` mark; a kept table's or display
    formula's crop follows it as its "original". Without kept crops the export is Docling's own.
    """
    import docling_core.transforms.serializer.markdown as markdown_module
    from docling_core.transforms.serializer.base import SerializationResult
    from docling_core.transforms.serializer.common import create_ser_result

    blocked = {"classification"}
    if not _CROP_LINKS:
        return document.export_to_markdown(blocked_meta_names=blocked)
    links = dict(_CROP_LINKS)

    def follow(result: SerializationResult, item: Any) -> SerializationResult:
        kept = links.get(getattr(item, "self_ref", ""))
        if kept is None or not result.text:
            return result
        return create_ser_result(
            text=f"{result.text}\n\n{_crop_link(kept[0], True)}", span_source=[result]
        )

    class CropPictureSerializer(markdown_module.MarkdownPictureSerializer):
        def _serialize_image_part(self, item: PictureItem, **kwargs: Any) -> SerializationResult:
            kept = links.get(item.self_ref)
            if kept is None:
                return super()._serialize_image_part(item=item, **kwargs)
            return create_ser_result(text=_crop_link(kept[0], False), span_source=item)

    class CropTableSerializer(markdown_module.MarkdownTableSerializer):
        def serialize(self, *, item: TableItem, **kwargs: Any) -> SerializationResult:
            return follow(super().serialize(item=item, **kwargs), item)

    class CropTextSerializer(markdown_module.MarkdownTextSerializer):
        def serialize(self, *, item: TextItem, **kwargs: Any) -> SerializationResult:
            result = super().serialize(item=item, **kwargs)
            if item.label != DocItemLabel.FORMULA or kwargs.get("is_inline_scope"):
                return result
            return follow(result, item)

    class CropDocSerializer(markdown_module.MarkdownDocSerializer):
        text_serializer: Any = CropTextSerializer()
        table_serializer: Any = CropTableSerializer()
        picture_serializer: Any = CropPictureSerializer()

    # `export_to_markdown` builds its serializer from this module name: swapping it for one call
    # keeps every parameter of Docling's own export while the crops are linked.
    original = markdown_module.MarkdownDocSerializer
    markdown_module.MarkdownDocSerializer = CropDocSerializer
    try:
        return document.export_to_markdown(blocked_meta_names=blocked)
    finally:
        markdown_module.MarkdownDocSerializer = original


def _block_payload(document_dict: dict[str, Any], markdown: str) -> list[dict[str, Any]]:
    blocks: list[dict[str, Any]] = []
    cursor = 0
    candidates: list[dict[str, Any]] = []
    for key in ("texts", "tables", "pictures"):
        value = document_dict.get(key, [])
        if isinstance(value, list):
            candidates.extend(item for item in value if isinstance(item, dict))

    for index, item in enumerate(candidates):
        text = str(item.get("text") or item.get("orig") or "").strip()
        if not text:
            continue
        start = markdown.find(text, cursor)
        if start < 0:
            start = cursor
        end = min(len(markdown), start + len(text))
        cursor = end
        provenance = item.get("prov")
        first_provenance = provenance[0] if isinstance(provenance, list) and provenance else {}
        bbox = first_provenance.get("bbox") if isinstance(first_provenance, dict) else None
        block: dict[str, Any] = {
            "id": str(item.get("self_ref") or f"block-{index}"),
            "type": str(item.get("label") or "block"),
            "text": text,
            "markdownStart": start,
            "markdownEnd": end,
            "readingOrder": index,
            "childrenRefs": [
                str(child.get("$ref"))
                for child in item.get("children", [])
                if isinstance(child, dict) and child.get("$ref")
            ],
        }
        parent = item.get("parent")
        if isinstance(parent, dict) and parent.get("$ref"):
            block["parentRef"] = str(parent["$ref"])
        charspan = first_provenance.get("charspan") if isinstance(first_provenance, dict) else None
        if (
            isinstance(charspan, list)
            and len(charspan) == 2
            and all(isinstance(value, int) and value >= 0 for value in charspan)
        ):
            block["sourceCharspan"] = charspan
        if isinstance(first_provenance, dict) and isinstance(first_provenance.get("page_no"), int):
            block["page"] = first_provenance["page_no"]
        if isinstance(bbox, dict) and all(name in bbox for name in ("l", "t", "r", "b")):
            block["boundingBox"] = {
                "left": bbox["l"],
                "top": bbox["t"],
                "right": bbox["r"],
                "bottom": bbox["b"],
            }
        blocks.append(block)
    return blocks


def convert(request: dict[str, Any]) -> dict[str, Any]:
    started = time.monotonic()
    source = Path(request["inputPath"])
    if not source.is_file():
        raise FileNotFoundError(source)
    max_input_bytes = request.get("maxInputBytes")
    if isinstance(max_input_bytes, int) and source.stat().st_size > max_input_bytes:
        raise ValueError("input_size_limit_exceeded")

    _report_progress("loading_engine", 0.02)
    options = request.get("options", {})
    _CROP_LINKS.clear()
    formulas = _formula_export(options)
    elements = _element_export(options)
    pipeline = _pipeline_class(formulas, elements)
    crops = formulas is not None or elements is not None
    converter = DocumentConverter(
        format_options={
            InputFormat.PDF: PdfFormatOption(
                pipeline_cls=pipeline,
                pipeline_options=_pipeline_options(elements is not None),
            ),
            # An image keeps Docling's own pipeline unless its crops are taken.
            InputFormat.IMAGE: ImageFormatOption(
                pipeline_cls=pipeline if crops else StandardPdfPipeline,
                pipeline_options=_pipeline_options(elements is not None),
            ),
        }
    )
    _report_progress("loading_engine", 0.07)
    max_pages = options.get("maxPages") if isinstance(options, dict) else None
    page_start = request.get("pageStart")
    page_end = request.get("pageEnd")
    page_range = None
    if isinstance(page_start, int) and isinstance(page_end, int):
        if page_start > page_end:
            raise ValueError("invalid_page_range")
        page_range = (page_start, page_end)
    if source.suffix.lower() != ".pdf":
        _report_progress("converting_document", 0.12)
    conversion = converter.convert(
        source,
        **({"max_num_pages": max_pages} if isinstance(max_pages, int) and max_pages > 0 else {}),
        **({"page_range": page_range} if page_range else {}),
    )
    _report_progress("serializing", 0.92)
    document = conversion.document
    markdown = _markdown(document).strip()
    if markdown:
        markdown += "\n"
    document_dict = document.export_to_dict()
    blocks = _block_payload(document_dict, markdown)
    confidence_values = [
        block.get("confidence") for block in blocks if isinstance(block.get("confidence"), (int, float))
    ]
    confidence = sum(confidence_values) / len(confidence_values) if confidence_values else None
    requires_ocr = not markdown.strip()
    warnings = []
    if requires_ocr:
        warnings.append(
            {
                "code": "empty_result",
                "messageKey": "errors.conversion.emptyResult",
                "recoverable": True,
            }
        )

    result: dict[str, Any] = {
        "status": "requires_ocr" if requires_ocr else "converted",
        "markdown": markdown,
        "contentHash": hashlib.sha256(markdown.encode("utf-8")).hexdigest(),
        "blocks": blocks,
        "assets": [],
        "engine": "docling",
        "engineVersion": "2.111.0",
        "profile": request["profile"],
        "options": request.get("options", {}),
        "warnings": warnings,
        "quality": {"textCoverage": 0 if requires_ocr else 1},
        "metadata": {
            "durationMs": int((time.monotonic() - started) * 1000),
            "ocrEngine": OCR_ENGINE,
        },
        "documentStructure": {
            "body": document_dict.get("body", {}).get("children", [])
            if isinstance(document_dict.get("body"), dict)
            else [],
            "groups": document_dict.get("groups", [])
            if isinstance(document_dict.get("groups"), list)
            else [],
            "pageCount": len(document_dict.get("pages", {}))
            if isinstance(document_dict.get("pages"), dict)
            else 0,
        },
        "rawStructuredResult": document_dict,
    }
    if confidence is not None:
        result["quality"]["confidence"] = confidence
    if formulas is not None:
        result["formulaImages"] = {"images": formulas.records, "skipped": formulas.skipped}
    if elements is not None:
        result["elementImages"] = {
            "images": elements.records,
            "skipped": elements.skipped,
            "ignored": elements.ignored,
        }
    _report_progress("serializing", 0.99)
    return result


def main() -> int:
    global _progress_reporter
    line = sys.stdin.readline()
    if not line:
        return 2
    request: dict[str, Any] = json.loads(line)
    request_id = request.get("requestId", "")

    def emit_progress(
        stage: str,
        progress: float,
        completed_pages: int | None,
        total_pages: int | None,
    ) -> None:
        event: dict[str, Any] = {
            "protocolVersion": PROTOCOL_VERSION,
            "requestId": request_id,
            "type": "progress",
            "stage": stage,
            "progress": max(0.0, min(1.0, progress)),
        }
        if completed_pages is not None:
            event["completedPages"] = completed_pages
        if total_pages is not None:
            event["totalPages"] = total_pages
        sys.stdout.write(json.dumps(event, separators=(",", ":")) + "\n")
        sys.stdout.flush()

    _progress_reporter = emit_progress
    try:
        if request.get("protocolVersion") != PROTOCOL_VERSION or request.get("command") != "convert":
            raise ValueError("unsupported_protocol")
        response = {
            "protocolVersion": PROTOCOL_VERSION,
            "requestId": request_id,
            "ok": True,
            "result": convert(request),
        }
    except Exception as error:  # transport boundary normalizes sidecar failures
        response = {
            "protocolVersion": PROTOCOL_VERSION,
            "requestId": request_id,
            "ok": False,
            "error": {
                "code": type(error).__name__,
                "messageKey": "errors.conversion.doclingFailed",
                "detail": str(error)[:500],
                "recoverable": True,
            },
        }
    sys.stdout.write(json.dumps(response, separators=(",", ":")) + "\n")
    sys.stdout.flush()
    _progress_reporter = None
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
