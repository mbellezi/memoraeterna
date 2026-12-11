/**
 * The navigation a PDF or EPUB carries as authored: the conversion package's reader
 * (`structure/native-navigation.ts`), which the app's structure reading shares with the lab, so the
 * native entries of a sheet are read the same way in both.
 */
export {
  nativeNavLimits,
  readEpubNativeNavigation,
  readNativeNavigation,
  readPdfNativeNavigation,
  readZipEntries,
  safeArchivePath,
  type EpubNativeNav,
  type NativeNav,
  type NativeNavEntry,
  type PdfNativeNav,
  type PdfOutlineNavEntry
} from "@app/conversion";
