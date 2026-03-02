#!/usr/bin/env node

import { Command } from "commander";
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, existsSync } from "fs";
import { resolve } from "path";
import { CurriculumAgent, CurriculumContext } from "../agent/curriculum-agent.js";
import { SpecParser } from "../ingest/spec-parser.js";
import { ReportParser } from "../ingest/report-parser.js";
import { MarkSchemeParser } from "../ingest/mark-scheme-parser.js";
import { GradeBoundaryParser } from "../ingest/grade-boundary-parser.js";
import { SchemeOfWork, SchemeOfWorkSchema } from "../models/scheme-of-work.js";
import { ExamSpecSchema } from "../models/spec.js";
import { ExaminerReportSchema } from "../models/examiner-report.js";
import { PaperMarkSchemeSchema } from "../models/mark-scheme.js";

const program = new Command();

program
  .name("exam-agent")
  .description(
    "AI curriculum agent that cross-references exam specs, examiner reports, grade boundaries, and mark schemes to provide curriculum-level planning intelligence."
  )
  .version("0.1.0");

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
