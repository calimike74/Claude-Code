import { ExamSpec } from "../models/spec.js";
import { ExaminerReport } from "../models/examiner-report.js";
import { GradeBoundaryTrend } from "../models/grade-boundary.js";
import { PaperMarkScheme } from "../models/mark-scheme.js";
import { TopicInsight } from "../analysis/cross-reference.js";

export type AlertSeverity = "critical" | "high" | "medium" | "info";

export interface Alert {
  id: string;
  severity: AlertSeverity;
  category: AlertCategory;
  topicId: string | null;
  title: string;
  detail: string;
  evidence: string[];
  actionRequired: string;
}

export type AlertCategory =
  | "allocation-gap" // teaching time vs exam weighting mismatch
  | "persistent-weakness" // same errors across multiple years
  | "command-word-mismatch" // exam demands higher-order thinking, teaching doesn't prepare for it
  | "unexamined-topic" // topic in spec but never tested (could appear any year)
  | "boundary-drift" // grade boundaries changing significantly
  | "facility-rate-outlier" // question performance far from expected
  | "recurring-examiner-advice"; // examiner keeps saying the same thing year after year

/**
 * Generates proactive alerts by analyzing patterns across data sources.
 * This is the "no one is building this" intelligence — the system that
 * notices things a human curriculum planner would miss.
 */
export class AlertGenerator {
  private spec: ExamSpec;

  constructor(spec: ExamSpec) {
    this.spec = spec;
  }

  generateAlerts(
    insights: TopicInsight[],
    trends: GradeBoundaryTrend[],
    reports: ExaminerReport[],
    markSchemes: PaperMarkScheme[]
  ): Alert[] {
    const alerts: Alert[] = [];
    let alertId = 0;

    const nextId = () => `alert-${++alertId}`;

    // --- 1. Allocation gap alerts ---
    for (const insight of insights) {
      if (insight.allocationGap >= 2) {
        alerts.push({
          id: nextId(),
          severity: "critical",
          category: "allocation-gap",
          topicId: insight.topicId,
          title: `Significant under-allocation: ${insight.topicTitle}`,
          detail: `This topic carries ${(insight.markWeighting * 100).toFixed(1)}% of exam marks but receives only ${insight.allocatedLessons} lesson(s). Data suggests ${Math.ceil(insight.recommendedLessons)} lessons are needed.`,
          evidence: [
            `Mark weighting: ${(insight.markWeighting * 100).toFixed(1)}%`,
            `Current allocation: ${insight.allocatedLessons} lessons`,
            `Recommended: ${Math.ceil(insight.recommendedLessons)} lessons`,
            `Weakness score: ${insight.weaknessScore}`,
          ],
          actionRequired: `Increase allocation by at least ${Math.ceil(insight.allocationGap)} lesson(s). Consider reducing time on over-allocated topics.`,
        });
      } else if (insight.allocationGap >= 1) {
        alerts.push({
          id: nextId(),
          severity: "high",
          category: "allocation-gap",
          topicId: insight.topicId,
          title: `Under-allocation: ${insight.topicTitle}`,
          detail: `Gap of ${insight.allocationGap} lesson(s) between current and recommended allocation.`,
          evidence: [
            `Allocated: ${insight.allocatedLessons}, Recommended: ${Math.ceil(insight.recommendedLessons)}`,
          ],
          actionRequired: `Consider adding ${Math.ceil(insight.allocationGap)} lesson(s) for this topic.`,
        });
      }
    }

    // --- 2. Persistent weakness alerts (same topic weak across multiple years) ---
    const topicYearWeakness = new Map<string, number>();
    for (const report of reports) {
      const weakTopicsThisYear = new Set<string>();
      for (const qp of report.questionPerformances) {
        const isWeak =
          (qp.facilityRate !== undefined && qp.facilityRate < 0.4) ||
          qp.weaknessesNoted.length >= 2 ||
          qp.commonErrors.length >= 2;
        if (isWeak) {
          for (const tid of qp.topicIds) {
            weakTopicsThisYear.add(tid);
          }
        }
      }
      for (const tid of weakTopicsThisYear) {
        topicYearWeakness.set(tid, (topicYearWeakness.get(tid) ?? 0) + 1);
      }
    }

    for (const [topicId, yearCount] of topicYearWeakness) {
      if (yearCount >= 3) {
        const insight = insights.find((i) => i.topicId === topicId);
        alerts.push({
          id: nextId(),
          severity: "critical",
          category: "persistent-weakness",
          topicId,
          title: `Persistent weakness: ${insight?.topicTitle ?? topicId}`,
          detail: `Students have performed poorly on this topic in ${yearCount} out of ${reports.length} exam sittings analyzed. This is not a one-off — it indicates a systemic teaching or learning gap.`,
          evidence: insight?.recurringErrors.slice(0, 5) ?? [],
          actionRequired: `Fundamentally review how this topic is taught. Consider different pedagogical approaches, not just more time.`,
        });
      } else if (yearCount >= 2) {
        const insight = insights.find((i) => i.topicId === topicId);
        alerts.push({
          id: nextId(),
          severity: "high",
          category: "persistent-weakness",
          topicId,
          title: `Recurring weakness: ${insight?.topicTitle ?? topicId}`,
          detail: `Poor performance on this topic in ${yearCount} sittings.`,
          evidence: insight?.recurringErrors.slice(0, 3) ?? [],
          actionRequired: `Review teaching approach and consider additional practice opportunities.`,
        });
      }
    }

    // --- 3. Command word mismatch alerts ---
    for (const insight of insights) {
      const higherOrder = ["evaluate", "analyse", "assess", "justify", "compare", "discuss"];
      const usedHigherOrder = insight.commandWordsUsed.filter((cw) =>
        higherOrder.includes(cw.toLowerCase())
      );

      if (usedHigherOrder.length > 0 && insight.averageFacilityRate !== null && insight.averageFacilityRate < 0.4) {
        alerts.push({
          id: nextId(),
          severity: "high",
          category: "command-word-mismatch",
          topicId: insight.topicId,
          title: `Higher-order demand unmet: ${insight.topicTitle}`,
          detail: `This topic is assessed using "${usedHigherOrder.join(", ")}" questions but students score poorly (facility rate ${(insight.averageFacilityRate * 100).toFixed(1)}%). Teaching may focus on knowledge recall rather than the analytical/evaluative skills the exam demands.`,
          evidence: [
            `Command words: ${usedHigherOrder.join(", ")}`,
            `Facility rate: ${(insight.averageFacilityRate * 100).toFixed(1)}%`,
          ],
          actionRequired: `Add explicit practice with "${usedHigherOrder[0]}" style questions. Model the expected response structure. Use mark schemes to show students what examiners expect.`,
        });
      }
    }

    // --- 4. Grade boundary drift alerts ---
    for (const trend of trends) {
      if (
        trend.trend !== "stable" &&
        Math.abs(trend.changePerYear) >= 2
      ) {
        alerts.push({
          id: nextId(),
          severity: "medium",
          category: "boundary-drift",
          topicId: null,
          title: `Grade ${trend.grade} boundary ${trend.trend}: ${trend.changePerYear > 0 ? "+" : ""}${trend.changePerYear} marks/year`,
          detail: `The ${trend.grade} grade boundary has been ${trend.trend} at ${Math.abs(trend.changePerYear)} marks per year. ${
            trend.trend === "rising"
              ? "This could mean papers are getting easier or cohorts are stronger — either way, students need higher raw marks."
              : "Falling boundaries suggest increasing difficulty. Adjust expectations and focus on areas where marks are harder to earn."
          }`,
          evidence: trend.dataPoints.map(
            (dp) => `${dp.session}: ${dp.rawMark} marks`
          ),
          actionRequired:
            trend.trend === "rising"
              ? `Ensure students are aiming for marks above the trending boundary, not historical averages.`
              : `Focus on securing marks in well-understood topics to compensate for increased difficulty elsewhere.`,
        });
      }
    }

    // --- 5. Recurring examiner advice alerts ---
    const adviceCounts = new Map<string, number>();
    for (const report of reports) {
      for (const advice of report.adviceToTeachers) {
        // Normalize for comparison
        const normalized = advice.toLowerCase().trim();
        adviceCounts.set(normalized, (adviceCounts.get(normalized) ?? 0) + 1);
      }
    }

    for (const [advice, count] of adviceCounts) {
      if (count >= 3) {
        alerts.push({
          id: nextId(),
          severity: "high",
          category: "recurring-examiner-advice",
          topicId: null,
          title: `Examiner advice repeated ${count} times across reports`,
          detail: `The following advice has appeared in ${count} of ${reports.length} examiner reports, suggesting it is systematically not being acted on: "${advice}"`,
          evidence: [`Appeared in ${count}/${reports.length} reports`],
          actionRequired: `This is a direct signal from the exam board. Incorporate this advice into your scheme of work explicitly.`,
        });
      }
    }

    // Sort: critical first, then high, then medium, then info
    const severityOrder: Record<AlertSeverity, number> = {
      critical: 0,
      high: 1,
      medium: 2,
      info: 3,
    };
    alerts.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

    return alerts;
  }
}
