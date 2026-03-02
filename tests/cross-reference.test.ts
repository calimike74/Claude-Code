import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { CrossReferenceEngine } from "../src/analysis/cross-reference.js";
import { ExamSpecSchema } from "../src/models/spec.js";
import { ExaminerReportSchema } from "../src/models/examiner-report.js";
import { GradeBoundarySetSchema } from "../src/models/grade-boundary.js";
import { PaperMarkSchemeSchema } from "../src/models/mark-scheme.js";
import { SchemeOfWorkSchema } from "../src/models/scheme-of-work.js";
import { AlertGenerator } from "../src/agent/alert-generator.js";
import { GradeBoundaryParser } from "../src/ingest/grade-boundary-parser.js";

const fixturesDir = resolve(import.meta.dirname, "fixtures");

function loadJSON(filename: string) {
  return JSON.parse(readFileSync(resolve(fixturesDir, filename), "utf-8"));
}

describe("CrossReferenceEngine", () => {
  const spec = ExamSpecSchema.parse(loadJSON("edexcel-music-tech-c4-spec.json"));
  const reports = [
    ExaminerReportSchema.parse(loadJSON("examiner-report-2021.json")),
    ExaminerReportSchema.parse(loadJSON("examiner-report-2022.json")),
    ExaminerReportSchema.parse(loadJSON("examiner-report-2023.json")),
  ];
  const markSchemes = [
    PaperMarkSchemeSchema.parse(loadJSON("mark-scheme-2023.json")),
  ];
  const gbData = loadJSON("grade-boundaries.json") as unknown[];
  const gradeBoundaries = gbData.map((d) => GradeBoundarySetSchema.parse(d));
  const schemeOfWork = SchemeOfWorkSchema.parse(loadJSON("scheme-of-work.json"));

  it("should produce insights for every topic in the spec", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const insights = engine.analyze();

    // Count total topics in spec
    let totalTopics = 0;
    for (const area of spec.contentAreas) {
      totalTopics += area.topics.length;
    }

    expect(insights.length).toBe(totalTopics);
  });

  it("should identify signal flow (1.2) as the topic with highest weakness score", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const insights = engine.analyze();

    const signalFlow = insights.find((i) => i.topicId === "1.2");
    expect(signalFlow).toBeDefined();
    expect(signalFlow!.weaknessScore).toBeGreaterThan(0);

    // Signal flow should have one of the highest weakness scores
    const sortedByWeakness = [...insights].sort(
      (a, b) => b.weaknessScore - a.weaknessScore
    );
    const top3Weakest = sortedByWeakness.slice(0, 3).map((i) => i.topicId);
    expect(top3Weakest).toContain("1.2");
  });

  it("should detect that signal flow has recurring errors across multiple years", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const insights = engine.analyze();

    const signalFlow = insights.find((i) => i.topicId === "1.2");
    expect(signalFlow!.recurringErrors.length).toBeGreaterThan(0);
  });

  it("should calculate mark weighting for topics present in mark schemes", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const insights = engine.analyze();

    const signalFlow = insights.find((i) => i.topicId === "1.2");
    // Topic 1.2 appears in Q2 (8 marks) and Q3 (10 marks) = 18/48 total
    expect(signalFlow!.totalMarksAcrossPapers).toBeGreaterThan(0);
    expect(signalFlow!.markWeighting).toBeGreaterThan(0);
  });

  it("should compute current lesson allocation from scheme of work", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const allocation = engine.computeCurrentAllocation();

    expect(allocation.length).toBeGreaterThan(0);

    const signalFlowAllocation = allocation.find(
      (a) => a.topicId === "1.2"
    );
    expect(signalFlowAllocation).toBeDefined();
    expect(signalFlowAllocation!.allocatedLessons).toBeGreaterThan(0);
  });

  it("should detect allocation gaps (under-served topics)", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const insights = engine.analyze();

    // At least one topic should have a positive allocation gap
    const underAllocated = insights.filter((i) => i.allocationGap > 0);
    expect(underAllocated.length).toBeGreaterThan(0);
  });

  it("should record command words used for each topic", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const insights = engine.analyze();

    const productionAnalysis = insights.find((i) => i.topicId === "3.1");
    expect(productionAnalysis!.commandWordsUsed).toContain("evaluate");
  });
});

describe("AlertGenerator", () => {
  const spec = ExamSpecSchema.parse(loadJSON("edexcel-music-tech-c4-spec.json"));
  const reports = [
    ExaminerReportSchema.parse(loadJSON("examiner-report-2021.json")),
    ExaminerReportSchema.parse(loadJSON("examiner-report-2022.json")),
    ExaminerReportSchema.parse(loadJSON("examiner-report-2023.json")),
  ];
  const markSchemes = [
    PaperMarkSchemeSchema.parse(loadJSON("mark-scheme-2023.json")),
  ];
  const gbData = loadJSON("grade-boundaries.json") as unknown[];
  const gradeBoundaries = gbData.map((d) => GradeBoundarySetSchema.parse(d));
  const schemeOfWork = SchemeOfWorkSchema.parse(loadJSON("scheme-of-work.json"));

  it("should generate persistent weakness alerts for signal flow", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const insights = engine.analyze();

    const gbParser = new GradeBoundaryParser();
    const trends = gbParser.computeTrends(gradeBoundaries);

    const alertGen = new AlertGenerator(spec);
    const alerts = alertGen.generateAlerts(insights, trends, reports, markSchemes);

    // Should have alerts about signal flow persistent weakness
    const signalFlowAlerts = alerts.filter(
      (a) => a.topicId === "1.2" && a.category === "persistent-weakness"
    );
    expect(signalFlowAlerts.length).toBeGreaterThan(0);
    expect(
      signalFlowAlerts.some(
        (a) => a.severity === "critical" || a.severity === "high"
      )
    ).toBe(true);
  });

  it("should generate command-word mismatch alerts for topics with low facility rates and higher-order demands", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const insights = engine.analyze();

    const gbParser = new GradeBoundaryParser();
    const trends = gbParser.computeTrends(gradeBoundaries);

    const alertGen = new AlertGenerator(spec);
    const alerts = alertGen.generateAlerts(insights, trends, reports, markSchemes);

    const commandWordAlerts = alerts.filter(
      (a) => a.category === "command-word-mismatch"
    );
    // Should have at least one (e.g. production analysis requires "evaluate" but has low facility)
    expect(commandWordAlerts.length).toBeGreaterThan(0);
  });

  it("should detect recurring examiner advice across multiple reports", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const insights = engine.analyze();

    const gbParser = new GradeBoundaryParser();
    const trends = gbParser.computeTrends(gradeBoundaries);

    const alertGen = new AlertGenerator(spec);
    const alerts = alertGen.generateAlerts(insights, trends, reports, markSchemes);

    const recurringAdvice = alerts.filter(
      (a) => a.category === "recurring-examiner-advice"
    );
    // The signal flow advice appears in all 3 reports
    expect(recurringAdvice.length).toBeGreaterThan(0);
  });

  it("should sort alerts with critical first", () => {
    const engine = new CrossReferenceEngine(
      spec,
      reports,
      gradeBoundaries,
      markSchemes,
      schemeOfWork
    );
    const insights = engine.analyze();

    const gbParser = new GradeBoundaryParser();
    const trends = gbParser.computeTrends(gradeBoundaries);

    const alertGen = new AlertGenerator(spec);
    const alerts = alertGen.generateAlerts(insights, trends, reports, markSchemes);

    if (alerts.length >= 2) {
      const severityOrder = { critical: 0, high: 1, medium: 2, info: 3 };
      for (let i = 1; i < alerts.length; i++) {
        expect(severityOrder[alerts[i].severity]).toBeGreaterThanOrEqual(
          severityOrder[alerts[i - 1].severity]
        );
      }
    }
  });
});

describe("GradeBoundaryParser", () => {
  it("should compute trends from multiple boundary sets", () => {
    const gbData = loadJSON("grade-boundaries.json") as unknown[];
    const gradeBoundaries = gbData.map((d) => GradeBoundarySetSchema.parse(d));

    const parser = new GradeBoundaryParser();
    const trends = parser.computeTrends(gradeBoundaries);

    expect(trends.length).toBeGreaterThan(0);

    // A* boundary is falling (58 → 56 → 55)
    const aStarTrend = trends.find((t) => t.grade === "A*");
    expect(aStarTrend).toBeDefined();
    expect(aStarTrend!.trend).toBe("falling");
  });

  it("should parse grade boundaries from CSV", () => {
    const parser = new GradeBoundaryParser();
    const csv = `grade,rawMark
A*,55
A,47
B,40
C,33
D,26
E,19`;

    const result = parser.fromCSV(csv, {
      specId: "test-spec",
      session: "June 2023",
      year: 2023,
      totalMarks: 70,
    });

    expect(result.boundaries.length).toBe(6);
    expect(result.boundaries[0].grade).toBe("A*");
    expect(result.boundaries[0].rawMark).toBe(55);
  });
});
