"use client";

import { Pause, Play, ArrowCounterClockwise } from "@phosphor-icons/react";
import { formatRoundClock } from "@/domain/engines/counterStrat";
import type { OperatorDuel, RoundPhase, UtilityEvent } from "@/domain/types";

interface RoundTimelineBarProps {
  maxClockSec: number;
  isPlaying: boolean;
  activePhase: RoundPhase | "all";
  utilityEvents: UtilityEvent[];
  operatorDuels: OperatorDuel[];
  onClockChange: (sec: number) => void;
  onTogglePlay: () => void;
  onResetClock: () => void;
  onSelectPhase: (phase: RoundPhase | "all") => void;
}

export function RoundTimelineBar({
  maxClockSec,
  isPlaying,
  activePhase,
  utilityEvents,
  operatorDuels,
  onClockChange,
  onTogglePlay,
  onResetClock,
  onSelectPhase,
}: RoundTimelineBarProps) {
  return (
    <div className="rounded-md border border-[#20242e] bg-[#111318] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? "Pause round timeline" : "Play round timeline"}
            className="flex h-8 w-8 items-center justify-center rounded border border-[#2d3342] bg-[#181b22] text-[#00aeef] transition hover:border-[#00aeef] hover:bg-[#00aeef]/14 active:scale-[0.97]"
          >
            {isPlaying ? <Pause size={15} weight="fill" /> : <Play size={15} weight="fill" />}
          </button>
          <button
            type="button"
            onClick={onResetClock}
            aria-label="Reset round timeline to full round"
            className="flex h-8 w-8 items-center justify-center rounded border border-[#20242e] bg-[#0c0e13] text-[#9aa3b2] transition hover:border-[#2d3342] hover:text-[#edf1f7] active:scale-[0.97]"
          >
            <ArrowCounterClockwise size={15} weight="bold" />
          </button>
          <div className="ml-1">
            <div className="font-mono text-xs font-semibold text-[#edf1f7]">
              Up to {formatRoundClock(maxClockSec)}
            </div>
            <div className="text-[11px] text-[#9aa3b2]">
              Drag to move the round clock, Space to play
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {(
            [
              { id: "all", label: "Full round" },
              { id: "early", label: "To 1:20" },
              { id: "mid", label: "1:20 to 0:50" },
              { id: "late", label: "From 0:50" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={activePhase === item.id}
              onClick={() => onSelectPhase(item.id)}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition ${
                activePhase === item.id
                  ? "border border-[#00aeef] bg-[#00aeef]/14 text-[#edf1f7]"
                  : "border border-[#20242e] bg-[#0c0e13] text-[#9aa3b2] hover:border-[#2d3342] hover:text-[#edf1f7]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrub Track with Utility & Operator Event Ticks */}
      <div className="relative mt-3 pt-2">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-2">
          {utilityEvents.map((ev) => (
            <span
              key={ev.id}
              style={{ left: `${Math.min(100, Math.max(0, ev.timestampSec))}%` }}
              className="absolute top-0.5 h-1.5 w-[2px] bg-[#3e8dc7]/40"
            />
          ))}
          {operatorDuels.map((duel) => (
            <span
              key={duel.id}
              style={{ left: `${Math.min(100, Math.max(0, duel.timestampSec))}%` }}
              className="absolute top-0 h-2 w-[3px] rounded-full bg-[#f43f5e]"
            />
          ))}
        </div>

        <input
          type="range"
          min={2}
          max={100}
          step={1}
          value={maxClockSec}
          onChange={(e) => onClockChange(Number(e.target.value))}
          aria-label="Round elapsed seconds"
          className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#1c202a] accent-[#00aeef]"
        />

        <div className="relative mt-1 h-4 font-mono text-[11px] text-[#828b9c]">
          <span className="absolute left-0">{formatRoundClock(0)}</span>
          {[20, 50].map((sec) => (
            <span key={sec} style={{ left: `${sec}%` }} className="absolute -translate-x-1/2">
              {formatRoundClock(sec)}
            </span>
          ))}
          <span className="absolute right-0">{formatRoundClock(100)}</span>
        </div>
      </div>
    </div>
  );
}
