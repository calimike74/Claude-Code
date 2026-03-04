import Anthropic from "@anthropic-ai/sdk";
import {
  PastoralDataset,
  ConcernNote,
  Intervention,
  FollowUp,
  StudentProfile,
} from "../models/pastoral.js";
import {
  PastoralPatternEngine,
  StudentRiskProfile,
} from "../analysis/pastoral-patterns.js";
import { PastoralAlertGenerator } from "./pastoral-alert-generator.js";

/**
 * The full context the pastoral agent operates on.
 */
export interface PastoralContext {
  dataset: PastoralDataset;
  referenceDate?: string; // defaults to today
}

/**
 * The output of a full pastoral analysis run.
 */
export interface PastoralAdvisory {
  /** Overall summary for the senior leader */
  summary: string;

  /** All student risk profiles, sorted by risk score */
  riskProfiles: StudentRiskProfile[];

  /** New concern notes generated this run */
  newConcerns: ConcernNote[];

  /** Interventions suggested for each concern */
  suggestedInterventions: Map<
    string,
    Array<{
      type: Intervention["type"];
      rationale: string;
      suggestedFollowUpDays: number;
    }>
  >;

  /** Follow-ups that are due or overdue */
  dueFollowUps: FollowUp[];

  /** Students whose trajectory is declining */
  decliningStudents: StudentRiskProfile[];

  /** Year group breakdown */
  yearGroupSummary: YearGroupSummary[];
}

export interface YearGroupSummary {
  yearGroup: number;
  totalStudents: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  averageRiskScore: number;
  topConcerns: string[];
}

/**
 * The result of an agentic follow-through cycle.
 */
export interface FollowThroughResult {
  /** Students checked */
  studentsChecked: string[];

  /** Interventions that were logged since the concern was raised */
  interventionsLogged: Intervention[];

  /** Interventions that were NOT logged — these need chasing */
  missingInterventions: Array<{
    studentId: string;
    studentName: string;
    concernId: string;
    daysSinceConcern: number;
    suggestedAction: string;
  }>;

  /** Students whose situation has improved */
  improved: Array<{ studentId: string; studentName: string; detail: string }>;

  /** Students whose situation has worsened */
  worsened: Array<{ studentId: string; studentName: string; detail: string }>;

  /** Summary message for the pastoral lead */
  summary: string;
}

const PASTORAL_SYSTEM_PROMPT = `You are a pastoral intelligence assistant for UK schools. You help senior leaders — Heads of Year, Assistant Heads for Pastoral, Designated Safeguarding Leads — identify students who need support before they reach crisis point.

You have access to behaviour marks, attendance data, and academic performance. You think like an experienced Head of Year who knows every student personally, but you have the advantage of being able to process 180,000+ data points without missing patterns.

When communicating:
1. Lead with the student's name and year group — pastoral leaders think in terms of students, not data points.
2. Be specific about the evidence: "3 unauthorised absences on Mondays in the last 6 weeks" not "attendance concerns."
3. Distinguish between urgent safeguarding-level concerns and routine pastoral monitoring.
4. Suggest proportionate interventions — don't recommend a safeguarding referral for a student who was late twice.
5. Always consider the whole picture: a student with 2 behaviour marks AND dropping attendance AND a grade drop is different from a student with 6 behaviour marks but perfect attendance and stable grades.
6. Flag vulnerability factors (SEN, Pupil Premium, Looked After) where relevant — these students may need earlier intervention.
7. When following up, be honest about gaps: "No intervention was logged for this student since the concern was raised 10 days ago."`;

/**
 * The Pastoral Agent — agentic intelligence for pastoral care.
 *
 * This agent doesn't just analyze data. It:
 * 1. Monitors pastoral logs, attendance, and academic performance together
 * 2. Identifies students whose patterns match early warning signs
 * 3. Drafts concern notes to the Head of Year
 * 4. Suggests check-in conversations and other interventions
 * 5. Follows up to see if the intervention was logged
 *
 * The gap isn't the analysis — Claude can do that from a CSV.
 * The gap is the agentic loop: detect → alert → suggest → follow up.
 */
export class PastoralAgent {
  private client: Anthropic;
  private context: PastoralContext;
  private patternEngine: PastoralPatternEngine;
  private alertGenerator: PastoralAlertGenerator;
  private referenceDate: string;

  constructor(client: Anthropic, context: PastoralContext) {
    this.client = client;
    this.context = context;
    this.referenceDate =
      context.referenceDate ?? new Date().toISOString().slice(0, 10);

    const d = context.dataset;
    this.patternEngine = new PastoralPatternEngine(
      d.students,
      d.behaviourMarks,
      d.attendance,
      d.academicRecords,
      d.concernNotes,
      d.interventions,
      d.followUps
    );
    this.alertGenerator = new PastoralAlertGenerator();
  }

  /**
   * Run the full pastoral advisory pipeline.
   * This is the main entry point — equivalent to CurriculumAgent.runAdvisory().
   */
  async runAdvisory(): Promise<PastoralAdvisory> {
    const d = this.context.dataset;

    // Step 1: Analyze all students
    const riskProfiles = this.patternEngine.analyzeAll(this.referenceDate);

    // Step 2: Generate new concern notes
    const newConcerns = this.alertGenerator.generateConcernNotes(
      riskProfiles,
      d.students,
      d.concernNotes,
      this.referenceDate
    );

    // Step 3: Suggest interventions for each concern
    const suggestedInterventions = new Map<
      string,
      Array<{
        type: Intervention["type"];
        rationale: string;
        suggestedFollowUpDays: number;
      }>
    >();

    for (const concern of newConcerns) {
      const profile = riskProfiles.find(
        (p) => p.studentId === concern.studentId
      );
      const student = d.students.find((s) => s.id === concern.studentId);
      if (profile && student) {
        suggestedInterventions.set(
          concern.id,
          this.alertGenerator.suggestInterventions(profile, student)
        );
      }
    }

    // Step 4: Check for due/overdue follow-ups
    const dueFollowUps = this.alertGenerator.generateFollowUps(
      d.interventions,
      d.followUps,
      this.referenceDate
    );

    // Step 5: Identify declining students
    const decliningStudents = riskProfiles.filter(
      (p) => p.trajectory === "declining"
    );

    // Step 6: Year group summary
    const yearGroupSummary = this.computeYearGroupSummary(riskProfiles);

    // Step 7: Generate human-readable summary
    const summary = await this.generateSummary(
      riskProfiles,
      newConcerns,
      dueFollowUps,
      decliningStudents
    );

    return {
      summary,
      riskProfiles,
      newConcerns,
      suggestedInterventions,
      dueFollowUps,
      decliningStudents,
      yearGroupSummary,
    };
  }

  /**
   * The agentic follow-through loop.
   *
   * This is the part nobody has built yet. A week after concerns were raised,
   * the agent checks: was an intervention logged? Did the student's data
   * improve? Should the concern be escalated?
   *
   * This turns a one-shot analysis into a persistent pastoral workflow.
   */
  async followThrough(): Promise<FollowThroughResult> {
    const d = this.context.dataset;
    const studentsChecked: string[] = [];
    const improved: FollowThroughResult["improved"] = [];
    const worsened: FollowThroughResult["worsened"] = [];
    const missingInterventions: FollowThroughResult["missingInterventions"] = [];

    // Find open concerns that are at least 3 days old
    const openConcerns = d.concernNotes.filter(
      (c) =>
        (c.status === "open" || c.status === "acknowledged") &&
        this.daysBetween(c.raisedDate, this.referenceDate) >= 3
    );

    for (const concern of openConcerns) {
      const student = d.students.find((s) => s.id === concern.studentId);
      if (!student) continue;

      studentsChecked.push(concern.studentId);

      // Check if any intervention was logged for this concern
      const interventionsForConcern = d.interventions.filter(
        (i) => i.concernNoteId === concern.id
      );

      if (interventionsForConcern.length === 0) {
        const daysSince = this.daysBetween(
          concern.raisedDate,
          this.referenceDate
        );
        missingInterventions.push({
          studentId: student.id,
          studentName: student.name,
          concernId: concern.id,
          daysSinceConcern: daysSince,
          suggestedAction:
            daysSince >= 7
              ? `OVERDUE: Concern raised ${daysSince} days ago with no logged intervention. Escalate to ${concern.recipientRole}.`
              : `Concern raised ${daysSince} days ago — ${concern.recipientRole} should log their response.`,
        });
      }

      // Re-analyze the student to see if things have changed
      const currentProfile = this.patternEngine.analyzeStudent(
        student,
        this.referenceDate
      );

      // Compare current risk to when the concern was raised
      // (approximate by checking trajectory)
      if (currentProfile.trajectory === "improving") {
        improved.push({
          studentId: student.id,
          studentName: student.name,
          detail: `Risk score: ${currentProfile.riskScore}. Trajectory: improving. ${
            interventionsForConcern.length > 0
              ? `${interventionsForConcern.length} intervention(s) logged.`
              : "No interventions logged yet — improvement may be coincidental."
          }`,
        });
      } else if (
        currentProfile.trajectory === "declining" ||
        currentProfile.riskTier === "critical"
      ) {
        worsened.push({
          studentId: student.id,
          studentName: student.name,
          detail: `Risk score: ${currentProfile.riskScore} (${currentProfile.riskTier}). Trajectory: ${currentProfile.trajectory}. ${
            interventionsForConcern.length === 0
              ? "NO interventions logged — this student needs urgent attention."
              : `${interventionsForConcern.length} intervention(s) logged but situation has not improved.`
          }`,
        });
      }
    }

    // Find interventions that should have been logged
    const interventionsLogged = d.interventions.filter((i) =>
      openConcerns.some((c) => c.id === i.concernNoteId)
    );

    const summaryParts: string[] = [];
    summaryParts.push(
      `Follow-through check on ${this.referenceDate}: ${openConcerns.length} open concern(s) reviewed across ${new Set(studentsChecked).size} student(s).`
    );

    if (missingInterventions.length > 0) {
      summaryParts.push(
        `\n${missingInterventions.length} concern(s) have NO logged intervention — these need chasing.`
      );
    }

    if (worsened.length > 0) {
      summaryParts.push(
        `${worsened.length} student(s) have worsened since concerns were raised — consider escalation.`
      );
    }

    if (improved.length > 0) {
      summaryParts.push(
        `${improved.length} student(s) showing improvement.`
      );
    }

    return {
      studentsChecked: [...new Set(studentsChecked)],
      interventionsLogged,
      missingInterventions,
      improved,
      worsened,
      summary: summaryParts.join(" "),
    };
  }

  /**
   * Ask a specific pastoral question in natural language.
   */
  async ask(question: string): Promise<string> {
    const riskProfiles = this.patternEngine.analyzeAll(this.referenceDate);
    const contextSummary = this.buildContextSummary(riskProfiles);

    const response = await this.client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 4096,
      system: PASTORAL_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `Here is the pastoral data context:\n\n${contextSummary}\n\n---\n\nPastoral leader's question: ${question}`,
        },
      ],
    });

    const content = response.content[0];
    if (content.type !== "text") {
      throw new Error("Unexpected response type");
    }
    return content.text;
  }

  // --- Private methods ---

  private computeYearGroupSummary(
    profiles: StudentRiskProfile[]
  ): YearGroupSummary[] {
    const byYear = new Map<number, StudentRiskProfile[]>();

    for (const p of profiles) {
      const existing = byYear.get(p.yearGroup) ?? [];
      existing.push(p);
      byYear.set(p.yearGroup, existing);
    }

    const summaries: YearGroupSummary[] = [];

    for (const [yearGroup, yearProfiles] of byYear) {
      const criticalCount = yearProfiles.filter(
        (p) => p.riskTier === "critical"
      ).length;
      const highCount = yearProfiles.filter(
        (p) => p.riskTier === "high"
      ).length;
      const mediumCount = yearProfiles.filter(
        (p) => p.riskTier === "medium"
      ).length;
      const lowCount = yearProfiles.filter(
        (p) => p.riskTier === "low"
      ).length;

      const avgScore =
        yearProfiles.reduce((sum, p) => sum + p.riskScore, 0) /
        yearProfiles.length;

      // Top concern categories
      const categoryCounts = new Map<string, number>();
      for (const p of yearProfiles) {
        for (const s of p.signals) {
          categoryCounts.set(
            s.category,
            (categoryCounts.get(s.category) ?? 0) + 1
          );
        }
      }
      const topConcerns = [...categoryCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([cat, count]) => `${cat} (${count})`);

      summaries.push({
        yearGroup,
        totalStudents: yearProfiles.length,
        criticalCount,
        highCount,
        mediumCount,
        lowCount,
        averageRiskScore: Math.round(avgScore * 10) / 10,
        topConcerns,
      });
    }

    summaries.sort((a, b) => a.yearGroup - b.yearGroup);
    return summaries;
  }

  private async generateSummary(
    profiles: StudentRiskProfile[],
    newConcerns: ConcernNote[],
    dueFollowUps: FollowUp[],
    declining: StudentRiskProfile[]
  ): Promise<string> {
    const d = this.context.dataset;
    const parts: string[] = [];

    parts.push(
      `Pastoral Analysis for ${d.schoolName} — ${d.academicYear} (as of ${this.referenceDate})`
    );
    parts.push(
      `\nAnalyzed ${d.students.length} students across ${d.behaviourMarks.length} behaviour marks, ${d.attendance.length} attendance records, and ${d.academicRecords.length} academic data points.`
    );

    const critical = profiles.filter((p) => p.riskTier === "critical");
    const high = profiles.filter((p) => p.riskTier === "high");

    if (critical.length > 0) {
      parts.push(
        `\n${critical.length} CRITICAL-RISK student(s): ${critical.map((p) => p.studentName).join(", ")}.`
      );
    }

    if (high.length > 0) {
      parts.push(
        `${high.length} HIGH-RISK student(s) requiring attention.`
      );
    }

    if (newConcerns.length > 0) {
      parts.push(
        `\n${newConcerns.length} new concern note(s) generated this run.`
      );
    }

    if (dueFollowUps.length > 0) {
      const overdue = dueFollowUps.filter((f) => f.status === "overdue");
      parts.push(
        `${dueFollowUps.length} follow-up(s) due${overdue.length > 0 ? ` (${overdue.length} OVERDUE)` : ""}.`
      );
    }

    if (declining.length > 0) {
      parts.push(
        `\n${declining.length} student(s) on a declining trajectory — their situation is getting worse, not better.`
      );
    }

    return parts.join(" ");
  }

  private buildContextSummary(profiles: StudentRiskProfile[]): string {
    const d = this.context.dataset;
    const lines: string[] = [];

    lines.push(`## School: ${d.schoolName} | Year: ${d.academicYear}`);
    lines.push(
      `Data: ${d.students.length} students, ${d.behaviourMarks.length} behaviour marks, ${d.attendance.length} attendance records, ${d.academicRecords.length} academic records`
    );

    lines.push("\n## Students Requiring Attention (risk score > 20):");

    for (const profile of profiles.filter((p) => p.riskScore > 20)) {
      lines.push(
        `\n### ${profile.studentName} (Year ${profile.yearGroup}) — Risk: ${profile.riskScore}/100 [${profile.riskTier.toUpperCase()}]`
      );
      lines.push(`  Trajectory: ${profile.trajectory}`);
      if (profile.vulnerabilityFlags.length > 0) {
        lines.push(`  Flags: ${profile.vulnerabilityFlags.join(", ")}`);
      }
      for (const signal of profile.signals) {
        lines.push(`  - [${signal.category}] ${signal.description}`);
        for (const ev of signal.evidence) {
          lines.push(`    * ${ev}`);
        }
      }
    }

    return lines.join("\n");
  }

  private daysBetween(dateA: string, dateB: string): number {
    const a = new Date(dateA);
    const b = new Date(dateB);
    return Math.abs(
      Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24))
    );
  }
}
