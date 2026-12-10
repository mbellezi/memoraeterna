-- F7 formula OCR: the audit admits the workload class `ocr` (formula crops read on `class:ocr`).
-- Every stored row keeps its class; the new check only widens the set it allows.
ALTER TABLE "ai_task_runs" DROP CONSTRAINT "ai_task_runs_workload_class";--> statement-breakpoint
ALTER TABLE "ai_task_runs" ADD CONSTRAINT "ai_task_runs_workload_class" CHECK ("ai_task_runs"."workload_class" is null or "ai_task_runs"."workload_class" in ('embed','decide','write-fast','write-quality','answer','ocr'));