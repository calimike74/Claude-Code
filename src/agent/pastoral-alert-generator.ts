import {
  ConcernNote,
  StudentProfile,
  Intervention,
  FollowUp,
} from "../models/pastoral.js";
import {
  StudentRiskProfile,
  RiskSignal,
} from "../analysis/pastoral-patterns.js";

export type PastoralAlertCategory = ConcernNote["category"];

/**
 * Generates pastoral concern notes and intervention suggestions
 * from student risk profiles.
 *
 * This is the "draft a concern note to the Head of Year" part of
 * the agentic loop. It turns quantitative risk signals into
 * actionable human-readable pastoral actions.
 */
export class PastoralAlertGenerator {
  /**
   * Generate concern notes for students who meet the alert threshold.
   * Returns new concern notes that haven't already been raised.
   */
  generateConcernNotes(
    riskProfiles: StudentRiskProfile[],
    students: StudentProfile[],
    existingConcerns: ConcernNote[],
    referenceDate: string
  ): ConcernNote[] {
    const concerns: ConcernNote[] = [];
    let noteId = existingConcerns.length;

    for (const profile of riskProfiles) {
      if (profile.riskTier === "low") continue;

      // Don't duplicate recent open concerns for the same student
      const hasRecentOpenConcern = existingConcerns.some(
        (c) =>
          c.studentId === profile.studentId &&
          (c.status === "open" || c.status === "acknowledged" || c.status === "in-progress") &&
          this.daysBetween(c.raisedDate, referenceDate) <= 14
      );
      if (hasRecentOpenConcern) continue;

      const student = students.find((s) => s.id === profile.studentId);
      if (!student) continue;

      const category = this.determineCategory(profile.signals);
      const severity = this.mapTierToSeverity(profile.riskTier);
      const recipientRole = this.determineRecipient(profile, student);
      const summary = this.buildSummary(profile, student);
      const evidence = this.buildEvidence(profile);
      const suggestedActions = this.suggestActions(profile, student);

      concerns.push({
        id: `concern-${++noteId}`,
        studentId: profile.studentId,
        raisedDate: referenceDate,
        raisedBy: "system",
        recipientRole,
        category,
        severity,
        summary,
        evidence,
        suggestedActions,
        status: "open",
      });
    }

    return concerns;
  }

  /**
   * Generate follow-up checks for existing interventions that are due.
   */
  generateFollowUps(
    interventions: Intervention[],
    existingFollowUps: FollowUp[],
    referenceDate: string
  ): FollowUp[] {
    const newFollowUps: FollowUp[] = [];
    let followUpId = existingFollowUps.length;

    for (const intervention of interventions) {
      // Check if follow-up date has passed and no follow-up exists
      if (!intervention.followUpDate) continue;
      if (intervention.followUpDate > referenceDate) continue;

      const existingFollowUp = existingFollowUps.find(
        (f) => f.interventionId === intervention.id
      );

      if (!existingFollowUp) {
        newFollowUps.push({
          id: `follow-up-${++followUpId}`,
          interventionId: intervention.id,
          scheduledDate: intervention.followUpDate,
          status: intervention.followUpDate < referenceDate ? "overdue" : "pending",
          notes: "",
          furtherActionRequired: false,
        });
      } else if (
        existingFollowUp.status === "pending" &&
        existingFollowUp.scheduledDate < referenceDate
      ) {
        // Mark as overdue — the system is following up
        existingFollowUp.status = "overdue";
      }
    }

    return newFollowUps;
  }

  /**
   * Suggest specific interventions for a student based on their risk profile.
   */
  suggestInterventions(
    profile: StudentRiskProfile,
    student: StudentProfile
  ): Array<{
    type: Intervention["type"];
    rationale: string;
    suggestedFollowUpDays: number;
  }> {
    const suggestions: Array<{
      type: Intervention["type"];
      rationale: string;
      suggestedFollowUpDays: number;
    }> = [];

    const signalCategories = new Set(profile.signals.map((s) => s.category));

    // Always suggest a check-in for medium+ risk
    if (profile.riskTier !== "low") {
      suggestions.push({
        type: "check-in-conversation",
        rationale: `${student.name} has a risk score of ${profile.riskScore} with ${profile.signals.length} active signals. A check-in conversation is the first step to understanding what's behind the data.`,
        suggestedFollowUpDays: 7,
      });
    }

    // Attendance-specific interventions
    if (
      signalCategories.has("attendance-decline") ||
      signalCategories.has("attendance-pattern")
    ) {
      suggestions.push({
        type: "parent-contact",
        rationale: "Attendance decline detected — parent/carer contact to establish whether there are home factors or to reinforce expectations.",
        suggestedFollowUpDays: 5,
      });
    }

    // Behaviour-specific interventions
    if (signalCategories.has("behaviour-escalation")) {
      suggestions.push({
        type: "restorative-meeting",
        rationale: "Behaviour is escalating — a restorative approach is more likely to address root causes than further sanctions.",
        suggestedFollowUpDays: 7,
      });
    }

    // Academic decline
    if (signalCategories.has("academic-decline")) {
      suggestions.push({
        type: "mentoring",
        rationale: "Academic performance declining — consider subject-specific mentoring or study skills support.",
        suggestedFollowUpDays: 14,
      });
    }

    // SEN students
    if (student.sen && profile.riskTier !== "low") {
      suggestions.push({
        type: "referral-senco",
        rationale: "Student has SEN — SENCO should review whether current support plan is adequate given the emerging concerns.",
        suggestedFollowUpDays: 7,
      });
    }

    // Looked after child — safeguarding consideration
    if (student.lookedAfterChild && profile.riskTier === "critical") {
      suggestions.push({
        type: "referral-safeguarding",
        rationale: "Looked After Child with critical risk score — designated safeguarding lead should be informed.",
        suggestedFollowUpDays: 3,
      });
    }

    // Sudden change — urgent
    if (signalCategories.has("sudden-change")) {
      suggestions.push({
        type: "referral-safeguarding",
        rationale: "Sudden behavioural change can be an indicator of safeguarding concerns — DSL should be aware.",
        suggestedFollowUpDays: 3,
      });
    }

    // Isolation concern
    if (signalCategories.has("isolation")) {
      suggestions.push({
        type: "mentoring",
        rationale: "Student appears to be disengaging — positive engagement and a trusted adult relationship may help.",
        suggestedFollowUpDays: 7,
      });
    }

    // Critical tier — consider report card
    if (profile.riskTier === "critical" && profile.signals.length >= 3) {
      suggestions.push({
        type: "report-card",
        rationale: "Multiple serious concerns across domains — a report card provides daily monitoring and a clear structure for improvement.",
        suggestedFollowUpDays: 5,
      });
    }

    return suggestions;
  }

  // --- Private helpers ---

  private determineCategory(signals: RiskSignal[]): PastoralAlertCategory {
    const categories = signals.map((s) => s.category);

    // If signals span multiple domains, it's a combined pattern
    const domains = new Set<string>();
    for (const cat of categories) {
      if (cat.includes("attendance")) domains.add("attendance");
      else if (cat.includes("behaviour") || cat === "persistent-negative")
        domains.add("behaviour");
      else if (cat === "academic-decline") domains.add("academic");
      else if (cat === "isolation") domains.add("isolation");
      else if (cat === "sudden-change") domains.add("sudden-change");
      else if (cat === "cross-domain") domains.add("cross-domain");
    }

    if (domains.has("cross-domain") || domains.size >= 3)
      return "combined-pattern";
    if (domains.has("sudden-change")) return "sudden-change";
    if (domains.has("isolation")) return "isolation-concern";
    if (domains.has("attendance")) return "attendance-decline";
    if (domains.has("behaviour")) return "behaviour-escalation";
    if (domains.has("academic")) return "academic-decline";
    return "combined-pattern";
  }

  private mapTierToSeverity(
    tier: StudentRiskProfile["riskTier"]
  ): ConcernNote["severity"] {
    switch (tier) {
      case "critical":
        return "critical";
      case "high":
        return "high";
      case "medium":
        return "medium";
      default:
        return "low";
    }
  }

  private determineRecipient(
    profile: StudentRiskProfile,
    student: StudentProfile
  ): string {
    if (profile.riskTier === "critical") return "Head of Year";
    if (
      profile.signals.some(
        (s) => s.category === "sudden-change" || s.category === "isolation"
      )
    )
      return "Head of Year";
    if (profile.riskTier === "high") return "Head of Year";
    return "Form Tutor";
  }

  private buildSummary(
    profile: StudentRiskProfile,
    student: StudentProfile
  ): string {
    const parts: string[] = [];
    parts.push(
      `${student.name} (Year ${student.yearGroup}) has been flagged with a ${profile.riskTier} risk score of ${profile.riskScore}/100.`
    );

    if (profile.trajectory === "declining") {
      parts.push("Their trajectory is declining.");
    }

    const topSignals = profile.signals
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    for (const signal of topSignals) {
      parts.push(signal.description + ".");
    }

    if (profile.vulnerabilityFlags.length > 0) {
      parts.push(
        `Note: ${student.name} is flagged as ${profile.vulnerabilityFlags.join(", ")}.`
      );
    }

    return parts.join(" ");
  }

  private buildEvidence(profile: StudentRiskProfile): string[] {
    const evidence: string[] = [];
    for (const signal of profile.signals) {
      evidence.push(...signal.evidence);
    }
    return evidence;
  }

  private suggestActions(
    profile: StudentRiskProfile,
    student: StudentProfile
  ): string[] {
    const interventions = this.suggestInterventions(profile, student);
    return interventions.map(
      (i) =>
        `${this.formatInterventionType(i.type)}: ${i.rationale} (follow up in ${i.suggestedFollowUpDays} days)`
    );
  }

  private formatInterventionType(type: Intervention["type"]): string {
    return type
      .split("-")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  }

  private daysBetween(dateA: string, dateB: string): number {
    const a = new Date(dateA);
    const b = new Date(dateB);
    return Math.abs(
      Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24))
    );
  }
}
