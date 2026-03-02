import {
  GradeBoundarySet,
  GradeBoundarySetSchema,
  GradeBoundaryTrend,
} from "../models/grade-boundary.js";

/**
 * Grade boundary data is typically structured enough to parse
 * without LLM assistance — it comes as CSV or tabular data.
 */
export class GradeBoundaryParser {
  /**
   * Parse grade boundary data from a structured object.
   */
  fromStructured(data: unknown): GradeBoundarySet {
    return GradeBoundarySetSchema.parse(data);
  }

  /**
   * Parse grade boundaries from CSV-style data.
   * Expected columns: grade,rawMark[,ums]
   */
  fromCSV(
    csv: string,
    metadata: {
      specId: string;
      session: string;
      year: number;
      totalMarks: number;
    }
  ): GradeBoundarySet {
    const lines = csv.trim().split("\n");
    const boundaries = lines
      .slice(1) // skip header
      .filter((line) => line.trim())
      .map((line) => {
        const parts = line.split(",").map((p) => p.trim());
        return {
          grade: parts[0],
          rawMark: parseInt(parts[1], 10),
          ...(parts[2] ? { ums: parseInt(parts[2], 10) } : {}),
        };
      });

    return GradeBoundarySetSchema.parse({
      id: `${metadata.specId}-gb-${metadata.session.replace(/\s+/g, "-").toLowerCase()}`,
      specId: metadata.specId,
      session: metadata.session,
      year: metadata.year,
      totalMarks: metadata.totalMarks,
      boundaries,
    });
  }

  /**
   * Compute grade boundary trends across multiple sessions.
   * This reveals whether the exam is getting harder or easier.
   */
  computeTrends(boundarySets: GradeBoundarySet[]): GradeBoundaryTrend[] {
    if (boundarySets.length < 2) return [];

    const specId = boundarySets[0].specId;
    const sorted = [...boundarySets].sort((a, b) => a.year - b.year);

    // Collect all grades that appear
    const allGrades = new Set<string>();
    for (const bs of sorted) {
      for (const b of bs.boundaries) {
        allGrades.add(b.grade);
      }
    }

    const trends: GradeBoundaryTrend[] = [];

    for (const grade of allGrades) {
      const dataPoints = sorted
        .map((bs) => {
          const boundary = bs.boundaries.find((b) => b.grade === grade);
          return boundary
            ? { session: bs.session, year: bs.year, rawMark: boundary.rawMark }
            : null;
        })
        .filter((dp): dp is NonNullable<typeof dp> => dp !== null);

      if (dataPoints.length < 2) continue;

      // Simple linear trend calculation
      const n = dataPoints.length;
      const sumX = dataPoints.reduce((s, dp) => s + dp.year, 0);
      const sumY = dataPoints.reduce((s, dp) => s + dp.rawMark, 0);
      const sumXY = dataPoints.reduce(
        (s, dp) => s + dp.year * dp.rawMark,
        0
      );
      const sumX2 = dataPoints.reduce((s, dp) => s + dp.year * dp.year, 0);

      const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);

      let trend: "rising" | "falling" | "stable";
      if (Math.abs(slope) < 0.5) {
        trend = "stable";
      } else if (slope > 0) {
        trend = "rising";
      } else {
        trend = "falling";
      }

      trends.push({
        specId,
        grade,
        dataPoints,
        trend,
        changePerYear: Math.round(slope * 100) / 100,
      });
    }

    return trends;
  }
}
