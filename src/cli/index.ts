#!/usr/bin/env node

import { Command } from "commander";
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, existsSync } from "fs";
import { resolve } from "path";
import { CurriculumAgent, CurriculumContext } from "../agent/curriculum-agent.js";
import { PastoralAgent, PastoralContext } from "../agent/pastoral-agent.js";
import { SpecParser } from "../ingest/spec-parser.js";
import { ReportParser } from "../ingest/report-parser.js";
import { MarkSchemeParser } from "../ingest/mark-scheme-parser.js";
import { GradeBoundaryParser } from "../ingest/grade-boundary-parser.js";
import { SchemeOfWork, SchemeOfWorkSchema } from "../models/scheme-of-work.js";
import { ExamSpecSchema } from "../models/spec.js";
import { ExaminerReportSchema } from "../models/examiner-report.js";
import { PaperMarkSchemeSchema } from "../models/mark-scheme.js";
import { PastoralDatasetSchema } from "../models/pastoral.js";

const program = new Command();

program
  .name("exam-agent")
  .description(
    "AI-powered school intelligence agent for curriculum planning and pastoral care."
  )
  .version("0.2.0");

program
  .command("analyze")
  .description("Run full curriculum advisory analysis")
  .requiredOption("--spec <path>", "Path to exam spec JSON file")
  .option("--reports <paths...>", "Paths to examiner report JSON files")
  .option("--mark-schemes <paths...>", "Paths to mark scheme JSON files")
  .option("--grade-boundaries <paths...>", "Paths to grade boundary JSON files")
  .option("--scheme-of-work <path>", "Path to scheme of work JSON file")
  .option("--format <format>", "Output format: text, json", "text")
  .action(async (options) => {
    const client = new Anthropic();

    // Load spec
    const specData = JSON.parse(readFileSync(resolve(options.spec), "utf-8"));
    const spec = ExamSpecSchema.parse(specData);

    // Load reports
    const reports = (options.reports ?? []).map((p: string) => {
      const data = JSON.parse(readFileSync(resolve(p), "utf-8"));
      return ExaminerReportSchema.parse(data);
    });

    // Load mark schemes
    const markSchemes = (options.markSchemes ?? []).map((p: string) => {
      const data = JSON.parse(readFileSync(resolve(p), "utf-8"));
      return PaperMarkSchemeSchema.parse(data);
    });

    // Load grade boundaries
    const gbParser = new GradeBoundaryParser();
    const gradeBoundaries = (options.gradeBoundaries ?? []).map((p: string) => {
      const data = JSON.parse(readFileSync(resolve(p), "utf-8"));
      return gbParser.fromStructured(data);
    });

    // Load scheme of work
    let schemeOfWork: SchemeOfWork | null = null;
    if (options.schemeOfWork) {
      const data = JSON.parse(
        readFileSync(resolve(options.schemeOfWork), "utf-8")
      );
      schemeOfWork = SchemeOfWorkSchema.parse(data);
    }

    const context: CurriculumContext = {
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork,
    };

    const agent = new CurriculumAgent(client, context);

    console.log("Running curriculum advisory analysis...\n");
    const advisory = await agent.runAdvisory();

    if (options.format === "json") {
      console.log(JSON.stringify(advisory, null, 2));
    } else {
      printAdvisory(advisory);
    }
  });

program
  .command("ask")
  .description("Ask a specific curriculum question")
  .requiredOption("--spec <path>", "Path to exam spec JSON file")
  .option("--reports <paths...>", "Paths to examiner report JSON files")
  .option("--mark-schemes <paths...>", "Paths to mark scheme JSON files")
  .option("--grade-boundaries <paths...>", "Paths to grade boundary JSON files")
  .option("--scheme-of-work <path>", "Path to scheme of work JSON file")
  .argument("<question>", "The curriculum question to ask")
  .action(async (question: string, options) => {
    const client = new Anthropic();

    const specData = JSON.parse(readFileSync(resolve(options.spec), "utf-8"));
    const spec = ExamSpecSchema.parse(specData);

    const reports = (options.reports ?? []).map((p: string) => {
      const data = JSON.parse(readFileSync(resolve(p), "utf-8"));
      return ExaminerReportSchema.parse(data);
    });

    const markSchemes = (options.markSchemes ?? []).map((p: string) => {
      const data = JSON.parse(readFileSync(resolve(p), "utf-8"));
      return PaperMarkSchemeSchema.parse(data);
    });

    const gbParser = new GradeBoundaryParser();
    const gradeBoundaries = (options.gradeBoundaries ?? []).map((p: string) => {
      const data = JSON.parse(readFileSync(resolve(p), "utf-8"));
      return gbParser.fromStructured(data);
    });

    let schemeOfWork: SchemeOfWork | null = null;
    if (options.schemeOfWork) {
      const data = JSON.parse(
        readFileSync(resolve(options.schemeOfWork), "utf-8")
      );
      schemeOfWork = SchemeOfWorkSchema.parse(data);
    }

    const context: CurriculumContext = {
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork,
    };

    const agent = new CurriculumAgent(client, context);
    const answer = await agent.ask(question);
    console.log(answer);
  });

program
  .command("ingest-spec")
  .description("Parse a raw specification document into structured JSON")
  .argument("<path>", "Path to raw spec text file")
  .action(async (path: string) => {
    const client = new Anthropic();
    const parser = new SpecParser(client);
    const rawText = readFileSync(resolve(path), "utf-8");
    const spec = await parser.parse(rawText);
    console.log(JSON.stringify(spec, null, 2));
  });

program
  .command("ingest-report")
  .description("Parse a raw examiner report into structured JSON")
  .argument("<path>", "Path to raw report text file")
  .requiredOption("--spec-id <id>", "The spec ID this report belongs to")
  .action(async (path: string, options: { specId: string }) => {
    const client = new Anthropic();
    const parser = new ReportParser(client);
    const rawText = readFileSync(resolve(path), "utf-8");
    const report = await parser.parse(rawText, options.specId);
    console.log(JSON.stringify(report, null, 2));
  });

// --- Pastoral commands ---

program
  .command("pastoral")
  .description("Run full pastoral pattern detection and generate concern notes")
  .requiredOption("--data <path>", "Path to pastoral dataset JSON file")
  .option("--date <date>", "Reference date (ISO format, defaults to today)")
  .option("--format <format>", "Output format: text, json", "text")
  .action(async (options) => {
    const client = new Anthropic();

    const rawData = JSON.parse(readFileSync(resolve(options.data), "utf-8"));
    const dataset = PastoralDatasetSchema.parse(rawData);

    const context: PastoralContext = {
      dataset,
      referenceDate: options.date,
    };

    const agent = new PastoralAgent(client, context);

    console.log("Running pastoral pattern detection...\n");
    const advisory = await agent.runAdvisory();

    if (options.format === "json") {
      // Convert Map to object for JSON serialization
      const jsonAdvisory = {
        ...advisory,
        suggestedInterventions: Object.fromEntries(advisory.suggestedInterventions),
      };
      console.log(JSON.stringify(jsonAdvisory, null, 2));
    } else {
      printPastoralAdvisory(advisory);
    }
  });

program
  .command("pastoral-follow-up")
  .description("Run agentic follow-through: check if interventions were logged and if students improved")
  .requiredOption("--data <path>", "Path to pastoral dataset JSON file")
  .option("--date <date>", "Reference date (ISO format, defaults to today)")
  .option("--format <format>", "Output format: text, json", "text")
  .action(async (options) => {
    const client = new Anthropic();

    const rawData = JSON.parse(readFileSync(resolve(options.data), "utf-8"));
    const dataset = PastoralDatasetSchema.parse(rawData);

    const context: PastoralContext = {
      dataset,
      referenceDate: options.date,
    };

    const agent = new PastoralAgent(client, context);

    console.log("Running pastoral follow-through check...\n");
    const result = await agent.followThrough();

    if (options.format === "json") {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printFollowThrough(result);
    }
  });

program
  .command("pastoral-ask")
  .description("Ask a specific pastoral question about the student data")
  .requiredOption("--data <path>", "Path to pastoral dataset JSON file")
  .option("--date <date>", "Reference date (ISO format, defaults to today)")
  .argument("<question>", "The pastoral question to ask")
  .action(async (question: string, options) => {
    const client = new Anthropic();

    const rawData = JSON.parse(readFileSync(resolve(options.data), "utf-8"));
    const dataset = PastoralDatasetSchema.parse(rawData);

    const context: PastoralContext = {
      dataset,
      referenceDate: options.date,
    };

    const agent = new PastoralAgent(client, context);
    const answer = await agent.ask(question);
    console.log(answer);
  });

// --- Print functions ---

function printPastoralAdvisory(advisory: any) {
  console.log("=".repeat(80));
  console.log("PASTORAL ADVISORY REPORT");
  console.log("=".repeat(80));
  console.log(`\n${advisory.summary}\n`);

  // Year group summary
  if (advisory.yearGroupSummary.length > 0) {
    console.log("-".repeat(80));
    console.log("YEAR GROUP OVERVIEW");
    console.log("-".repeat(80));
    for (const yg of advisory.yearGroupSummary) {
      console.log(
        `\n  Year ${yg.yearGroup}: ${yg.totalStudents} students | Avg risk: ${yg.averageRiskScore} | Critical: ${yg.criticalCount} | High: ${yg.highCount} | Medium: ${yg.mediumCount}`
      );
      if (yg.topConcerns.length > 0) {
        console.log(`    Top concerns: ${yg.topConcerns.join(", ")}`);
      }
    }
  }

  // Risk profiles (critical and high only for text output)
  const urgentProfiles = advisory.riskProfiles.filter(
    (p: any) => p.riskTier === "critical" || p.riskTier === "high"
  );
  if (urgentProfiles.length > 0) {
    console.log(`\n${"-".repeat(80)}`);
    console.log("STUDENTS REQUIRING ATTENTION");
    console.log("-".repeat(80));
    for (const profile of urgentProfiles) {
      const icon = profile.riskTier === "critical" ? "[!!!]" : "[!!]";
      console.log(
        `\n${icon} ${profile.studentName} (Year ${profile.yearGroup}) — Risk: ${profile.riskScore}/100 [${profile.riskTier.toUpperCase()}]`
      );
      console.log(`    Trajectory: ${profile.trajectory}`);
      if (profile.vulnerabilityFlags.length > 0) {
        console.log(`    Flags: ${profile.vulnerabilityFlags.join(", ")}`);
      }
      for (const signal of profile.signals) {
        console.log(`    - ${signal.description}`);
        for (const ev of signal.evidence) {
          console.log(`      * ${ev}`);
        }
      }
    }
  }

  // New concern notes
  if (advisory.newConcerns.length > 0) {
    console.log(`\n${"-".repeat(80)}`);
    console.log("NEW CONCERN NOTES");
    console.log("-".repeat(80));
    for (const concern of advisory.newConcerns) {
      console.log(
        `\n  [${concern.severity.toUpperCase()}] → ${concern.recipientRole}`
      );
      console.log(`  ${concern.summary}`);
      if (concern.suggestedActions.length > 0) {
        console.log(`  Suggested actions:`);
        for (const action of concern.suggestedActions) {
          console.log(`    - ${action}`);
        }
      }
    }
  }

  // Declining students
  if (advisory.decliningStudents.length > 0) {
    console.log(`\n${"-".repeat(80)}`);
    console.log("DECLINING TRAJECTORIES");
    console.log("-".repeat(80));
    for (const student of advisory.decliningStudents) {
      console.log(
        `  ${student.studentName} (Year ${student.yearGroup}) — Risk: ${student.riskScore} [${student.riskTier}]`
      );
    }
  }

  // Due follow-ups
  if (advisory.dueFollowUps.length > 0) {
    console.log(`\n${"-".repeat(80)}`);
    console.log("FOLLOW-UPS DUE");
    console.log("-".repeat(80));
    for (const followUp of advisory.dueFollowUps) {
      const status = followUp.status === "overdue" ? "OVERDUE" : "Due";
      console.log(
        `  [${status}] Intervention ${followUp.interventionId} — scheduled ${followUp.scheduledDate}`
      );
    }
  }

  console.log(`\n${"=".repeat(80)}`);
}

function printFollowThrough(result: any) {
  console.log("=".repeat(80));
  console.log("PASTORAL FOLLOW-THROUGH REPORT");
  console.log("=".repeat(80));
  console.log(`\n${result.summary}\n`);

  if (result.missingInterventions.length > 0) {
    console.log("-".repeat(80));
    console.log("MISSING INTERVENTIONS — ACTION REQUIRED");
    console.log("-".repeat(80));
    for (const missing of result.missingInterventions) {
      console.log(
        `\n  ${missing.studentName} (concern ${missing.concernId})`
      );
      console.log(`    ${missing.suggestedAction}`);
    }
  }

  if (result.worsened.length > 0) {
    console.log(`\n${"-".repeat(80)}`);
    console.log("STUDENTS WHOSE SITUATION HAS WORSENED");
    console.log("-".repeat(80));
    for (const w of result.worsened) {
      console.log(`\n  ${w.studentName}`);
      console.log(`    ${w.detail}`);
    }
  }

  if (result.improved.length > 0) {
    console.log(`\n${"-".repeat(80)}`);
    console.log("STUDENTS SHOWING IMPROVEMENT");
    console.log("-".repeat(80));
    for (const imp of result.improved) {
      console.log(`\n  ${imp.studentName}`);
      console.log(`    ${imp.detail}`);
    }
  }

  console.log(`\n${"=".repeat(80)}`);
}

function printAdvisory(advisory: ReturnType<typeof Object>) {
  const a = advisory as any;

  console.log("=".repeat(80));
  console.log("CURRICULUM ADVISORY REPORT");
  console.log("=".repeat(80));
  console.log(`\n${a.summary}\n`);

  if (a.alerts.length > 0) {
    console.log("-".repeat(80));
    console.log("ALERTS");
    console.log("-".repeat(80));
    for (const alert of a.alerts) {
      const icon =
        alert.severity === "critical"
          ? "[!!!]"
          : alert.severity === "high"
            ? "[!!]"
            : alert.severity === "medium"
              ? "[!]"
              : "[i]";
      console.log(`\n${icon} ${alert.title}`);
      console.log(`    ${alert.detail}`);
      if (alert.evidence.length > 0) {
        console.log(`    Evidence: ${alert.evidence.join("; ")}`);
      }
      console.log(`    Action: ${alert.actionRequired}`);
    }
  }

  if (a.recommendations.length > 0) {
    console.log(`\n${"-".repeat(80)}`);
    console.log("RECOMMENDATIONS");
    console.log("-".repeat(80));
    for (const rec of a.recommendations) {
      console.log(
        `\n[${rec.priority.toUpperCase()}] ${rec.topicTitle} (${rec.topicId})`
      );
      console.log(`    Current: ${rec.currentLessons} lessons → Recommended: ${rec.recommendedLessons} lessons`);
      console.log(`    ${rec.rationale}`);
      if (rec.suggestedActivities.length > 0) {
        console.log(`    Suggested activities:`);
        for (const act of rec.suggestedActivities) {
          console.log(`      - ${act}`);
        }
      }
    }
  }

  if (a.unexaminedTopics.length > 0) {
    console.log(`\n${"-".repeat(80)}`);
    console.log("WATCH LIST: Spec topics not yet examined");
    console.log("-".repeat(80));
    for (const topic of a.unexaminedTopics) {
      console.log(`  - ${topic}`);
    }
  }

  console.log(`\n${"-".repeat(80)}`);
  console.log("GRADE BOUNDARY TRENDS");
  console.log("-".repeat(80));
  console.log(a.boundaryAnalysis);

  console.log(`\n${"=".repeat(80)}`);
}

program.parse();
