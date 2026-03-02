import { z } from "zod";

/**
 * Grade boundary for a single grade in a single session.
 */
export const GradeBoundaryEntrySchema = z.object({
  grade: z.string(), // "A*", "A", "B", "C", "D", "E", "U"
  rawMark: z.number(),
  ums: z.number().optional(), // uniform mark scale equivalent
});

export type GradeBoundaryEntry = z.infer<typeof GradeBoundaryEntrySchema>;

/**
 * Full grade boundary data for one exam session.
 */
export const GradeBoundarySetSchema = z.object({
  id: z.string(),
  specId: z.string(),
  session: z.string(), // "June 2023"
  year: z.number(),
  totalMarks: z.number(),
  boundaries: z.array(GradeBoundaryEntrySchema),
  meanMark: z.number().optional(),
  medianMark: z.number().optional(),
  standardDeviation: z.number().optional(),
});

export type GradeBoundarySet = z.infer<typeof GradeBoundarySetSchema>;

/**
 * Grade boundary trends across multiple sessions — used for
 * detecting difficulty drift and cohort performance shifts.
 */
export const GradeBoundaryTrendSchema = z.object({
  specId: z.string(),
  grade: z.string(),
  dataPoints: z.array(
    z.object({
      session: z.string(),
      year: z.number(),
      rawMark: z.number(),
    })
  ),
  trend: z.enum(["rising", "falling", "stable"]),
  changePerYear: z.number(), // average marks per year
});

export type GradeBoundaryTrend = z.infer<typeof GradeBoundaryTrendSchema>;
