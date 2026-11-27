import type {
  AnchorCounterImpact,
  CoachBriefingReport,
  CoachBriefingSection,
  CounterPin,
  CounterSimResult,
  OperatorAnchorProfile,
  ScoutAnalysisResult,
  WallSegment,
} from "@/domain/types";
import {
  computeSightlineOcclusion,
  hasUnobstructedLineOfSight,
} from "@/domain/engines/sightlineRaycast";

function angularDifferenceDeg(a: number, b: number): number {
  const diff = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return diff;
}

function evaluateFlashDisruption(
  anchor: OperatorAnchorProfile,
  flashPins: CounterPin[],
  walls: WallSegment[]
): number {
  let maxDisruption = 0;

  for (const pin of flashPins) {
    const dist = Math.hypot(pin.x - anchor.anchor.x, pin.y - anchor.anchor.y);
    if (dist > 0.34) continue;
    if (!hasUnobstructedLineOfSight(anchor.anchor, { x: pin.x, y: pin.y }, walls)) {
      continue;
    }

    const angleToFlash =
      (((Math.atan2(pin.y - anchor.anchor.y, pin.x - anchor.anchor.x) * 180) / Math.PI) + 360) %
      360;
    const offAxis = angularDifferenceDeg(anchor.aimAngleDeg, angleToFlash);
    if (offAxis > 75) continue;

    const angleFactor = 1 - offAxis / 85;
    const distFactor = Math.max(0.25, 1 - dist / 0.38);
    const score = Math.min(92, angleFactor * distFactor * 95);
    if (score > maxDisruption) {
      maxDisruption = score;
    }
  }

  return Number(maxDisruption.toFixed(1));
}

function evaluateReconCoverage(
  anchor: OperatorAnchorProfile,
  reconPins: CounterPin[],
  walls: WallSegment[]
): number {
  let maxCoverage = 0;

  for (const pin of reconPins) {
    const dist = Math.hypot(pin.x - anchor.anchor.x, pin.y - anchor.anchor.y);
    if (dist > 0.28) continue;
    if (!hasUnobstructedLineOfSight(anchor.anchor, { x: pin.x, y: pin.y }, walls)) {
      continue;
    }

    const score = Math.min(90, Math.max(30, (1 - dist / 0.32) * 95));
    if (score > maxCoverage) {
      maxCoverage = score;
    }
  }

  return Number(maxCoverage.toFixed(1));
}

export function simulateCounterStrats(
  anchors: OperatorAnchorProfile[],
  walls: WallSegment[],
  pins: CounterPin[]
): CounterSimResult {
  const totalDuels = anchors.reduce((sum, a) => sum + a.duelCount, 0);
  const baselineWeightedFk =
    totalDuels === 0
      ? 0
      : anchors.reduce((sum, a) => sum + a.firstKillWinPct * a.duelCount, 0) / totalDuels;

  if (anchors.length === 0 || pins.length === 0) {
    return {
      pins,
      totalCorridorOccludedPct: 0,
      historicalEngagementsDenied: 0,
      baselineFirstKillPct: Number(baselineWeightedFk.toFixed(1)),
      projectedFirstKillPct: Number(baselineWeightedFk.toFixed(1)),
      estimatedFirstKillDropPct: 0,
      recommendedDeployWindowSec: null,
      anchorImpacts: [],
      tacticalVerdict:
        anchors.length === 0
          ? "No Operator anchors present under current filters. Broaden economy or side filters to run counter-strat occlusion."
          : "Click directly on the 2D tactical blueprint to deploy a Counter-Smoke, Flash, or Recon pin and compute geometric sightline denial.",
    };
  }

  const smokePins = pins.filter((p) => p.kind === "smoke");
  const flashPins = pins.filter((p) => p.kind === "flash");
  const reconPins = pins.filter((p) => p.kind === "recon");

  let weightedOccluded = 0;
  let weightedMitigation = 0;
  let totalDenied = 0;
  let earliestRecommendedSec: number | null = null;

  const anchorImpacts: AnchorCounterImpact[] = anchors.map((anchor) => {
    const sightline = computeSightlineOcclusion(
      anchor.anchor,
      anchor.aimAngleDeg,
      anchor.fovDeg,
      walls,
      smokePins
    );
    const smokeOccludedPct = sightline.occludedPct;
    const flashDisruptionPct = evaluateFlashDisruption(anchor, flashPins, walls);
    const reconCoveragePct = evaluateReconCoverage(anchor, reconPins, walls);

    // Combine orthogonal counter effects using probabilistic union (capped at 94%)
    const smokeFrac = smokeOccludedPct / 100;
    const flashFrac = (flashDisruptionPct / 100) * 0.72;
    const reconFrac = (reconCoveragePct / 100) * 0.45;
    const combined =
      (1 - (1 - smokeFrac) * (1 - flashFrac) * (1 - reconFrac)) * 100;
    const combinedMitigationPct = Number(Math.min(94, combined).toFixed(1));

    const duelsDenied = Math.round((anchor.duelCount * combinedMitigationPct) / 100);
    const recommendedDeploySec = Math.max(2, anchor.medianPeekSec - 3);

    if (combinedMitigationPct >= 25) {
      if (
        earliestRecommendedSec === null ||
        recommendedDeploySec < earliestRecommendedSec
      ) {
        earliestRecommendedSec = recommendedDeploySec;
      }
    }

    weightedOccluded += smokeOccludedPct * anchor.duelCount;
    weightedMitigation += combinedMitigationPct * anchor.duelCount;
    totalDenied += duelsDenied;

    return {
      anchorId: anchor.id,
      zone: anchor.zone,
      player: anchor.primaryPlayer,
      smokeOccludedPct,
      flashDisruptionPct,
      reconCoveragePct,
      combinedMitigationPct,
      medianPeekSec: anchor.medianPeekSec,
      recommendedDeploySec,
      duelsDenied,
      counteredPolygon: sightline.counteredPolygon,
    };
  });

  anchorImpacts.sort((a, b) => b.combinedMitigationPct - a.combinedMitigationPct);

  const totalCorridorOccludedPct =
    totalDuels === 0 ? 0 : Number((weightedOccluded / totalDuels).toFixed(1));
  const avgMitigationFrac =
    totalDuels === 0 ? 0 : weightedMitigation / totalDuels / 100;

  // Empirically scale expected sniper first-kill rate reduction with geometric denial
  const projectedFirstKillPct = Number(
    Math.max(8, baselineWeightedFk * (1 - avgMitigationFrac * 0.68)).toFixed(1)
  );
  const estimatedFirstKillDropPct = Number(
    Math.max(0, baselineWeightedFk - projectedFirstKillPct).toFixed(1)
  );

  const topImpact = anchorImpacts[0];
  const tacticalVerdict =
    topImpact && topImpact.combinedMitigationPct >= 25
      ? `Primary impact on ${topImpact.zone} (${topImpact.player}): ${topImpact.combinedMitigationPct}% sightline mitigation (${topImpact.duelsDenied} historical duels denied). Deploy counter-utility by T+${topImpact.recommendedDeploySec}s (clock ${formatRoundClock(topImpact.recommendedDeploySec)}) before median Op peek at T+${topImpact.medianPeekSec}s.`
      : "Current pin placement misses the opponent's primary sniper corridors. Reposition smoke closer to the choke sightline or flash within line-of-sight of the active anchor.";

  return {
    pins,
    totalCorridorOccludedPct,
    historicalEngagementsDenied: totalDenied,
    baselineFirstKillPct: Number(baselineWeightedFk.toFixed(1)),
    projectedFirstKillPct,
    estimatedFirstKillDropPct,
    recommendedDeployWindowSec: earliestRecommendedSec,
    anchorImpacts,
    tacticalVerdict,
  };
}

export function formatRoundClock(elapsedSec: number): string {
  const remaining = Math.max(0, 100 - Math.round(elapsedSec));
  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function generateCoachBriefing(
  analysis: ScoutAnalysisResult,
  counterSim: CounterSimResult
): CoachBriefingReport {
  const { seriesMeta, matchedRounds, matchedWinRatePct, signatureSetups, operatorProfile, heatmap } =
    analysis;

  const topSetup = signatureSetups[0];
  const topAnchor = operatorProfile.anchors[0];
  const topHotspot = heatmap.hotspots[0];

  const headline = `Pre-Match Tactical Dossier: ${seriesMeta.teamName} on ${seriesMeta.mapId.toUpperCase()} (${seriesMeta.circuit})`;
  const summary = `Sample covers ${matchedRounds} filtered rounds (${matchedWinRatePct}% opponent round win rate) from ${seriesMeta.tournament}. Operator deployment rate sits at ${operatorProfile.opBuyRatePct}% with a ${operatorProfile.predictabilityIndex}/100 angle predictability index.`;

  const utilityBullets: string[] = [];
  if (topHotspot) {
    utilityBullets.push(
      `Primary utility density concentrates around ${topHotspot.nearestCallout} (${topHotspot.eventCount} tracked casts across ${matchedRounds} rounds).`
    );
  }
  for (const setup of signatureSetups.slice(0, 3)) {
    utilityBullets.push(
      `${setup.label}: deployed in ${setup.frequencyPct}% of rounds (${setup.roundCount}/${matchedRounds}) at median clock ${formatRoundClock(setup.medianTimestampSec)} (T+${setup.medianTimestampSec}s) using ${setup.abilities.join(", ")} -> ${setup.winRatePct}% opponent win rate.`
    );
  }
  if (utilityBullets.length === 0) {
    utilityBullets.push(
      "No repeating multi-round utility clusters detected under the active filter set."
    );
  }

  const operatorBullets: string[] = [
    `Economy trigger: Operator purchases spike at ${operatorProfile.buyTriggerLabel}; overall sniper first-kill rate is ${operatorProfile.overallFirstKillPct}% (${operatorProfile.totalDuels} tracked engagements).`,
    `Post-shot discipline: sniper repositions after first contact in ${operatorProfile.repositionRatePct}% of duels (predictability index ${operatorProfile.predictabilityIndex}/100).`,
  ];
  for (const anchor of operatorProfile.anchors.slice(0, 3)) {
    const duelWord = anchor.duelCount === 1 ? "engagement" : "engagements";
    operatorBullets.push(
      `Anchor ${anchor.zone} (${anchor.primaryPlayer} on ${anchor.agents.join("/")}): ${anchor.duelCount} ${duelWord}, ${anchor.firstKillWinPct}% first-kill conversion, median peek at clock ${formatRoundClock(anchor.medianPeekSec)} (T+${anchor.medianPeekSec}s).`
    );
  }

  const counterBullets: string[] = [];
  if (counterSim.pins.length > 0) {
    counterBullets.push(counterSim.tacticalVerdict);
    counterBullets.push(
      `Aggregate geometric impact: ${counterSim.totalCorridorOccludedPct}% sniper corridor occluded; projected opponent Op first-kill rate drops from ${counterSim.baselineFirstKillPct}% to ${counterSim.projectedFirstKillPct}% (-${counterSim.estimatedFirstKillDropPct} pts).`
    );
  } else {
    if (topAnchor) {
      const targetSec = Math.max(2, topAnchor.medianPeekSec - 3);
      counterBullets.push(
        `Priority anti-Operator call: deny ${topAnchor.zone} before clock ${formatRoundClock(targetSec)} (T+${targetSec}s) whenever ${seriesMeta.teamName} enters the round above ${operatorProfile.buyTriggerCredits.toLocaleString("en-US")} team credits.`
      );
    }
    if (topSetup) {
      counterBullets.push(
        `Anti-utility timing call: bait or delay ${topSetup.label} around T+${topSetup.medianTimestampSec}s before committing site hit utility.`
      );
    }
  }

  const sections: CoachBriefingSection[] = [
    { title: "1. Utility Placement & Signature Setups", bullets: utilityBullets },
    { title: "2. Operator Tendency & Sniper Profile", bullets: operatorBullets },
    { title: "3. Actionable Counter-Strat Calls", bullets: counterBullets },
  ];

  const markdownLines: string[] = [
    `# ${headline}`,
    "",
    `- **Tournament:** ${seriesMeta.tournament} (${seriesMeta.circuit} | Patch ${seriesMeta.patch})`,
    `- **Series Reference:** \`${seriesMeta.gridSeriesRef}\``,
    `- **Matchup:** ${seriesMeta.teamName} vs ${seriesMeta.opponentName}`,
    `- **Filtered Sample:** ${matchedRounds} rounds (${matchedWinRatePct}% opponent win rate)`,
    "",
    `> ${summary}`,
    "",
  ];

  for (const sec of sections) {
    markdownLines.push(`## ${sec.title}`, "");
    for (const bullet of sec.bullets) {
      markdownLines.push(`- ${bullet}`);
    }
    markdownLines.push("");
  }

  return {
    generatedAt: new Date().toISOString(),
    headline,
    summary,
    sections,
    markdown: markdownLines.join("\n"),
  };
}
