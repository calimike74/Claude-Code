import Anthropic from "@anthropic-ai/sdk";
import { ExamSpec } from "../models/spec.js";
import { ExaminerReport } from "../models/examiner-report.js";
import { GradeBoundarySet } from "../models/grade-boundary.js";
import { PaperMarkScheme } from "../models/mark-scheme.js";
import { SchemeOfWork } from "../models/scheme-of-work.js";
import { CrossReferenceEngine, TopicInsight } from "../analysis/cross-reference.js";
import { GradeBoundaryParser } from "../ingest/grade-boundary-parser.js";
import { Alert, AlertGenerator, AlertSeverity } from "./alert-generator.js";

/**
 * The full data context the agent operates on.
 */
export interface CurriculumContext {
  spec: ExamSpec;
  reports: ExaminerReport[];
  gradeBoundaries: GradeBoundarySet[];
  markSchemes: PaperMarkScheme[];
  schemeOfWork: SchemeOfWork | null;
}

/**
 * A structured curriculum advisory output.
 */
export interface CurriculumAdvisory {
  /** Overall summary of the analysis */
  summary: string;

  /** Per-topic insights sorted by urgency */
  topicInsights: TopicInsight[];

  /** Proactive alerts for the teacher */
  alerts: Alert[];

  /** Concrete scheme-of-work adjustments */
  recommendations: Recommendation[];

  /** Grade boundary trend analysis */
  boundaryAnalysis: string;

  /** Topics that are spec-required but never examined (watch list) */
  unexaminedTopics: string[];
}

export interface Recommendation {
  topicId: string;
  topicTitle: string;
  currentLessons: number;
  recommendedLessons: number;
  rationale: string;
  priority: "critical" | "high" | "medium" | "low";
  suggestedActivities: string[];
}

const ADVISORY_SYSTEM_PROMPT = `You are an expert curriculum advisor for UK exam board qualifications. You have deep knowledge of how exam boards structure specifications, how examiner reports signal teaching priorities, and how grade boundary data reveals difficulty trends.

Your role is NOT to mark individual student work. You operate at the CURRICULUM PLANNING level — helping teachers optimize their schemes of work based on hard data from multiple exam sittings.

You think like a head of department who has read every examiner report for the past five years, memorized the grade boundaries, and cross-referenced them with the mark schemes to understand exactly where students lose marks and why.

When providing advice:
1. Always cite specific evidence (question numbers, years, facility rates, examiner quotes).
2. Quantify the impact — "this topic carries X% of marks but gets Y% of teaching time."
3. Be actionable — don't just say "teach this better", say "allocate one additional lesson focusing on [specific skill] using [specific approach]."
4. Distinguish between topics that are intrinsically difficult vs. topics that are poorly taught (examiner reports reveal this distinction).
5. Flag topics where the exam's command words demand higher-order thinking but the scheme of work only covers lower-order objectives.`;

/**
 * The Curriculum Agent — the agentic intelligence layer.
 *
 * This agent doesn't just answer questions. It proactively cross-references
 * the full data context and generates alerts, recommendations, and insights
 * that a curriculum planner needs but wouldn't think to ask for.
 */
export class CurriculumAgent {
  private client: Anthropic;
  private context: CurriculumContext;
  private crossRef: CrossReferenceEngine;
  private alertGenerator: AlertGenerator;

  constructor(client: Anthropic, context: CurriculumContext) {
    this.client = client;
    this.context = context;
    this.crossRef = new CrossReferenceEngine(
      context.spec,
      context.reports,
      context.gradeBoundaries,
      context.markSchemes,
      context.schemeOfWork
    );
    this.alertGenerator = new AlertGenerator(context.spec);
  }

  /**
   * Run the full advisory pipeline — the main entry point.
   * Produces a complete CurriculumAdvisory with insights, alerts,
   * and actionable recommendations.
   */
  async runAdvisory(): Promise<CurriculumAdvisory> {
    // Step 1: Cross-reference all data sources
    const topicInsights = this.crossRef.analyze();

    // Step 2: Compute grade boundary trends
    const gbParser = new GradeBoundaryParser();
    const trends = gbParser.computeTrends(this.context.gradeBoundaries);

    // Step 3: Generate proactive alerts
    const alerts = this.alertGenerator.generateAlerts(
      topicInsights,
      trends,
      this.context.reports,
      this.context.markSchemes
    );

    // Step 4: Find topics in spec that have never appeared in exams
    const examinedTopicIds = new Set<string>();
    for (const ms of this.context.markSchemes) {
      for (const q of ms.questions) {
        for (const tid of q.topicIds) {
          examinedTopicIds.add(tid);
        }
      }
    }
    const unexaminedTopics: string[] = [];
    for (const area of this.context.spec.contentAreas) {
      for (const topic of area.topics) {
        if (!examinedTopicIds.has(topic.id)) {
          unexaminedTopics.push(`${topic.id}: ${topic.title}`);
        }
      }
    }

    // Step 5: Use Claude to synthesize the data into human-readable advisory
    const recommendations = await this.generateRecommendations(topicInsights, alerts);
    const summary = await this.generateSummary(topicInsights, alerts, trends);
    const boundaryAnalysis = this.summarizeBoundaryTrends(trends);

    return {
      summary,
      topicInsights,
      alerts,
      recommendations,
      boundaryAnalysis,
      unexaminedTopics,
    };
  }

  /**
   * Ask the agent a specific curriculum question in natural language.
   * The agent has the full data context and will cite specific evidence.
   */
  async ask(question: string): Promise<string> {
    const topicInsights = this.crossRef.analyze();
    const contextSummary = this.buildContextSummary(topicInsights);

    const response = await this.client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 4096,
      system: ADVISORY_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `Here is the complete curriculum data context:\n\n${contextSummary}\n\n---\n\nTeacher's question: ${question}`,
        },
      ],
    });

    const content = response.content[0];
    if (content.type !== "text") {
      throw new Error("Unexpected response type");
    }
    return content.text;
  }

  private async generateRecommendations(
    insights: TopicInsight[],
    alerts: Alert[]
  ): Promise<Recommendation[]> {
    const recommendations: Recommendation[] = [];

    // Topics with significant allocation gaps
    const underAllocated = insights.filter((i) => i.allocationGap > 0.5);

    for (const insight of underAllocated) {
      const relatedAlerts = alerts.filter(
        (a) => a.topicId === insight.topicId
      );

      let priority: Recommendation["priority"];
      if (insight.allocationGap > 2) {
        priority = "critical";
      } else if (
        insight.allocationGap > 1 ||
        relatedAlerts.some((a) => a.severity === "critical")
      ) {
        priority = "high";
      } else if (insight.weaknessScore > 5) {
        priority = "medium";
      } else {
        priority = "low";
      }

      const rationale = this.buildRationale(insight, relatedAlerts);

      // Generate suggested activities based on command words and weaknesses
      const suggestedActivities = this.suggestActivities(insight);

      recommendations.push({
        topicId: insight.topicId,
        topicTitle: insight.topicTitle,
        currentLessons: insight.allocatedLessons,
        recommendedLessons: Math.ceil(insight.recommendedLessons),
        rationale,
        priority,
        suggestedActivities,
      });
    }

    // Sort: critical first, then high, then by gap size
    const priorityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
    recommendations.sort(
      (a, b) =>
        priorityOrder[a.priority] - priorityOrder[b.priority] ||
        b.recommendedLessons -
          b.currentLessons -
          (a.recommendedLessons - a.currentLessons)
    );

    return recommendations;
  }

  private buildRationale(insight: TopicInsight, alerts: Alert[]): string {
    const parts: string[] = [];

    if (insight.markWeighting > 0) {
      parts.push(
        `This topic carries ${(insight.markWeighting * 100).toFixed(1)}% of marks across analyzed papers.`
      );
    }

    if (insight.averageFacilityRate !== null) {
      parts.push(
        `Average facility rate: ${(insight.averageFacilityRate * 100).toFixed(1)}% — ${
          insight.averageFacilityRate < 0.4
            ? "students find this very challenging"
            : insight.averageFacilityRate < 0.6
              ? "moderate difficulty"
              : "generally well-answered"
        }.`
      );
    }

    if (insight.recurringErrors.length > 0) {
      parts.push(
        `Recurring errors: ${insight.recurringErrors.slice(0, 3).join("; ")}.`
      );
    }

    if (insight.allocatedLessons > 0) {
      parts.push(
        `Currently allocated ${insight.allocatedLessons} lesson(s); data suggests ${Math.ceil(insight.recommendedLessons)} would be more appropriate.`
      );
    }

    if (alerts.length > 0) {
      parts.push(
        `${alerts.length} alert(s) raised for this topic.`
      );
    }

    return parts.join(" ");
  }

  private suggestActivities(insight: TopicInsight): string[] {
    const activities: string[] = [];

    // If command words include higher-order verbs, suggest appropriate activities
    const higherOrder = ["evaluate", "analyse", "assess", "justify", "compare"];
    const usedHigherOrder = insight.commandWordsUsed.filter((cw) =>
      higherOrder.includes(cw.toLowerCase())
    );

    if (usedHigherOrder.length > 0) {
      activities.push(
        `Practice ${usedHigherOrder.join("/")} questions under timed conditions — the exam requires higher-order responses on this topic.`
      );
    }

    if (insight.recurringErrors.length > 0) {
      activities.push(
        `Error analysis workshop: give students exemplar answers containing common errors (${insight.recurringErrors[0]}) and have them identify/correct the mistakes.`
      );
    }

    if (
      insight.averageFacilityRate !== null &&
      insight.averageFacilityRate < 0.4
    ) {
      activities.push(
        `Scaffolded practice: break down the topic into sub-skills and build up to full exam-style questions progressively.`
      );
    }

    if (activities.length === 0) {
      activities.push(
        `Additional exam-style practice with peer/self-assessment using the mark scheme.`
      );
    }

    return activities;
  }

  private async generateSummary(
    insights: TopicInsight[],
    alerts: Alert[],
    trends: Array<{ grade: string; trend: string; changePerYear: number }>
  ): Promise<string> {
    const criticalAlerts = alerts.filter((a) => a.severity === "critical");
    const highAlerts = alerts.filter((a) => a.severity === "high");
    const underAllocated = insights.filter((i) => i.allocationGap > 0.5);

    const parts: string[] = [];

    parts.push(
      `Analysis of ${this.context.spec.component} (${this.context.spec.board} ${this.context.spec.qualification} ${this.context.spec.subject}) based on ${this.context.reports.length} examiner report(s), ${this.context.markSchemes.length} mark scheme(s), and ${this.context.gradeBoundaries.length} grade boundary set(s).`
    );

    if (criticalAlerts.length > 0) {
      parts.push(
        `\n\n⚠ ${criticalAlerts.length} CRITICAL ALERT(S): Topics where student performance is significantly below expectations relative to teaching time allocated.`
      );
    }

    if (highAlerts.length > 0) {
      parts.push(
        `${highAlerts.length} HIGH-PRIORITY alert(s) requiring attention.`
      );
    }

    if (underAllocated.length > 0) {
      parts.push(
        `\n\n${underAllocated.length} topic(s) appear under-allocated in the current scheme of work relative to their exam weighting and student difficulty data.`
      );
    }

    const risingBoundaries = trends.filter((t) => t.trend === "rising");
    if (risingBoundaries.length > 0) {
      parts.push(
        `\nGrade boundaries trending upward for ${risingBoundaries.map((t) => t.grade).join(", ")} — suggesting the paper may be getting easier or cohorts stronger. Monitor for content drift.`
      );
    }

    return parts.join(" ");
  }

  private summarizeBoundaryTrends(
    trends: Array<{ grade: string; trend: string; changePerYear: number }>
  ): string {
    if (trends.length === 0) return "Insufficient grade boundary data for trend analysis.";

    const lines = trends.map(
      (t) =>
        `Grade ${t.grade}: ${t.trend} (${t.changePerYear > 0 ? "+" : ""}${t.changePerYear} marks/year)`
    );

    return `Grade boundary trends:\n${lines.join("\n")}`;
  }

  private buildContextSummary(insights: TopicInsight[]): string {
    const lines: string[] = [];

    lines.push(`## Specification: ${this.context.spec.component}`);
    lines.push(
      `Board: ${this.context.spec.board} | Qualification: ${this.context.spec.qualification} | Subject: ${this.context.spec.subject}`
    );
    lines.push(`Total marks: ${this.context.spec.totalMarks} | Duration: ${this.context.spec.duration}`);
    lines.push(
      `Data sources: ${this.context.reports.length} examiner reports, ${this.context.markSchemes.length} mark schemes, ${this.context.gradeBoundaries.length} grade boundary sets`
    );

    lines.push("\n## Topic Analysis (sorted by allocation gap):");
    for (const insight of insights.slice(0, 20)) {
      lines.push(
        `\n### ${insight.topicId}: ${insight.topicTitle} [${insight.contentArea}]`
      );
      lines.push(`  Mark weighting: ${(insight.markWeighting * 100).toFixed(1)}%`);
      lines.push(`  Weakness score: ${insight.weaknessScore}`);
      if (insight.averageFacilityRate !== null) {
        lines.push(
          `  Avg facility rate: ${(insight.averageFacilityRate * 100).toFixed(1)}%`
        );
      }
      lines.push(`  Allocated lessons: ${insight.allocatedLessons}`);
      lines.push(`  Recommended lessons: ${insight.recommendedLessons}`);
      lines.push(`  Allocation gap: ${insight.allocationGap > 0 ? "+" : ""}${insight.allocationGap}`);
      if (insight.recurringErrors.length > 0) {
        lines.push(
          `  Recurring errors: ${insight.recurringErrors.slice(0, 3).join("; ")}`
        );
      }
      if (insight.commandWordsUsed.length > 0) {
        lines.push(
          `  Command words: ${insight.commandWordsUsed.join(", ")}`
        );
      }
    }

    return lines.join("\n");
  }
}
