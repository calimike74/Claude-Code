/**
 * Exam Curriculum Agent
 *
 * An AI agent that operates at the curriculum-planning level. It ingests
 * exam specifications, cross-references them with examiner reports,
 * grade boundary data, and mark schemes — then proactively alerts
 * teachers to curriculum gaps and provides data-driven recommendations.
 *
 * Example alert:
 *   "Students consistently lose marks on Q3-style questions about signal
 *    flow in recording environments. Your current scheme of work allocates
 *    two lessons to this; the data suggests three would be more appropriate."
 *
 * This is not an answer-marking tool. It thinks at the curriculum level.
 */

// Models
export * from "./models/index.js";

// Ingestion
export * from "./ingest/index.js";

// Analysis
export * from "./analysis/index.js";

// Agent
export * from "./agent/index.js";
