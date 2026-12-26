import React from "react";
import { useCurrentFrame, useVideoConfig } from "../../frame";
import { Icon, type IconName } from "../../stageshow/kit/parts";
import { useCardMotion } from "./CardStage";
import { CARD_LIMITS, CARD_TYPE, clipText, initials, percentOf, rowEnter, sparkline } from "./cardLogic";

const STRONG = "var(--ss-text-strong)";
const SOFT = "color-mix(in srgb, var(--ss-text-strong) 72%, transparent)";
const ACCENT = "var(--ss-accent)";
const ACCENT_SOFT = "var(--ss-accent-soft)";

/** The block every layout animates: fade and shift from useCardMotion. */
const Block: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => {
  const m = useCardMotion();
  return (
    <div style={{ opacity: m.opacity, transform: `translateY(${m.shift}px)`, width: "100%", ...style }}>{children}</div>
  );
};

/** A round tile with an icon, tinted with the accent. */
const IconTile: React.FC<{ name: IconName; size: number }> = ({ name, size }) => (
  <div
    style={{
      width: size,
      height: size,
      borderRadius: size / 2,
      background: ACCENT_SOFT,
      color: ACCENT,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      flex: "none",
    }}
  >
    <Icon name={name} size={Math.round(size * 0.5)} stroke={1.8} />
  </div>
);

// ----------------------------------------------------------------- TitleCard

export interface TitleCardProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
}

/** Opening or closing title: an eyebrow chip, a large title and a ghosted app window behind the text. */
export const TitleCard: React.FC<TitleCardProps> = ({ title, subtitle, eyebrow }) => {
  const m = useCardMotion();
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", display: "flex", alignItems: "center" }}>
      <div
        data-dc-ghost
        style={{
          position: "absolute",
          right: 0,
          bottom: 40,
          width: 820,
          height: 500,
          borderRadius: 28,
          border: `2px solid ${ACCENT}`,
          background: ACCENT_SOFT,
          opacity: 0.55 * m.opacity,
          transform: `rotate(-4deg) translateY(${m.shift * 2}px)`,
        }}
      >
        <div style={{ display: "flex", gap: 10, padding: 22 }}>
          {[0, 1, 2].map((i) => (
            <span key={i} style={{ width: 16, height: 16, borderRadius: 8, background: ACCENT, opacity: 0.6 }} />
          ))}
        </div>
      </div>
      <Block style={{ maxWidth: 1300, position: "relative" }}>
        {eyebrow ? (
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 12,
              padding: "10px 24px",
              borderRadius: 999,
              background: ACCENT_SOFT,
              color: ACCENT,
              fontSize: CARD_TYPE.eyebrow,
              fontWeight: 600,
              letterSpacing: 1,
              marginBottom: 32,
            }}
          >
            <Icon name="bolt" size={28} filled />
            {clipText(eyebrow, CARD_LIMITS.label)}
          </div>
        ) : null}
        <div style={{ fontSize: CARD_TYPE.title, fontWeight: 700, lineHeight: 1.1, color: STRONG, letterSpacing: -1.5 }}>
          {clipText(title, CARD_LIMITS.title)}
        </div>
        {subtitle ? (
          <div style={{ fontSize: CARD_TYPE.subtitle, lineHeight: 1.35, color: SOFT, marginTop: 28, maxWidth: 1000 }}>
            {clipText(subtitle, CARD_LIMITS.subtitle)}
          </div>
        ) : null}
      </Block>
    </div>
  );
};

// ------------------------------------------------------------------ StatCard

export interface StatCardProps {
  /** The big number, for example "42" or "87%". A percent also draws a ring. */
  value: string;
  label: string;
  delta?: string;
  note?: string;
}

/** One big number with a label. A percent value draws a progress ring, any other value a rising sparkline. */
export const StatCard: React.FC<StatCardProps> = ({ value, label, delta, note }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pct = percentOf(value);
  const grow = Math.min(1, frame / (fps * 1.2));
  return (
    <Block style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 96 }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: CARD_TYPE.label, fontWeight: 600, color: SOFT, letterSpacing: 1, textTransform: "uppercase" }}>
          {clipText(label, CARD_LIMITS.label)}
        </div>
        <div style={{ fontSize: CARD_TYPE.value, fontWeight: 800, lineHeight: 1.05, color: STRONG, letterSpacing: -4, marginTop: 12 }}>
          {clipText(value, 12)}
        </div>
        {delta ? (
          <div
            style={{
              display: "inline-block",
              marginTop: 20,
              padding: "8px 22px",
              borderRadius: 999,
              background: "var(--ss-success-soft)",
              color: "var(--ss-success-text)",
              fontSize: CARD_TYPE.label,
              fontWeight: 700,
            }}
          >
            {clipText(delta, 20)}
          </div>
        ) : null}
        {note ? (
          <div style={{ fontSize: CARD_TYPE.note, color: SOFT, marginTop: 28, maxWidth: 800, lineHeight: 1.35 }}>
            {clipText(note, CARD_LIMITS.note)}
          </div>
        ) : null}
      </div>
      <div style={{ flex: "none" }}>{pct !== null ? <Ring value={pct * grow} /> : <Spark progress={grow} />}</div>
    </Block>
  );
};

const Ring: React.FC<{ value: number }> = ({ value }) => {
  const r = 150;
  const c = 2 * Math.PI * r;
  return (
    <svg width={380} height={380} viewBox="0 0 380 380" data-dc-ring>
      <circle cx={190} cy={190} r={r} fill="none" stroke={ACCENT_SOFT} strokeWidth={36} />
      <circle
        cx={190}
        cy={190}
        r={r}
        fill="none"
        stroke={ACCENT}
        strokeWidth={36}
        strokeLinecap="round"
        strokeDasharray={`${c * value} ${c}`}
        transform="rotate(-90 190 190)"
      />
    </svg>
  );
};

const Spark: React.FC<{ progress: number }> = ({ progress }) => {
  const pts = sparkline(8);
  const w = 560;
  const h = 300;
  const shown = Math.max(2, Math.ceil(pts.length * progress));
  const path = pts
    .slice(0, shown)
    .map((p, i) => `${i === 0 ? "M" : "L"} ${((i / (pts.length - 1)) * w).toFixed(1)} ${(h - p * h).toFixed(1)}`)
    .join(" ");
  return (
    <svg width={w + 24} height={h + 24} viewBox={`-12 -12 ${w + 24} ${h + 24}`} data-dc-spark>
      <path d={path} fill="none" stroke={ACCENT} strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" />
      <path d={`${path} L ${(((shown - 1) / (pts.length - 1)) * w).toFixed(1)} ${h} L 0 ${h} Z`} fill={ACCENT_SOFT} />
    </svg>
  );
};

// ------------------------------------------------------------------ ListCard

export interface ListItem {
  icon: IconName;
  text: string;
}
/** Three to five items. A list of two or six is a type error. */
export type ListItems =
  | [ListItem, ListItem, ListItem]
  | [ListItem, ListItem, ListItem, ListItem]
  | [ListItem, ListItem, ListItem, ListItem, ListItem];

export interface ListCardProps {
  title: string;
  items: ListItems;
}

/** A title and three to five rows, each with an icon tile. Rows enter one after another. */
export const ListCard: React.FC<ListCardProps> = ({ title, items }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <Block style={{ maxWidth: 1400 }}>
      <div style={{ fontSize: CARD_TYPE.listTitle, fontWeight: 700, color: STRONG, letterSpacing: -1, marginBottom: 48 }}>
        {clipText(title, CARD_LIMITS.title)}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
        {items.map((it, i) => {
          const p = rowEnter(i, frame, fps);
          return (
            <div
              key={i}
              style={{ display: "flex", alignItems: "center", gap: 32, opacity: p, transform: `translateX(${(1 - p) * 40}px)` }}
            >
              <IconTile name={it.icon} size={88} />
              <div style={{ fontSize: CARD_TYPE.item, fontWeight: 500, color: STRONG, lineHeight: 1.25 }}>
                {clipText(it.text, CARD_LIMITS.item)}
              </div>
            </div>
          );
        })}
      </div>
    </Block>
  );
};

// ----------------------------------------------------------------- QuoteCard

export interface QuoteCardProps {
  quote: string;
  by: string;
  role?: string;
}

/** A quote with a large quote mark and an avatar tile with initials. */
export const QuoteCard: React.FC<QuoteCardProps> = ({ quote, by, role }) => (
  <Block style={{ maxWidth: 1400, position: "relative" }}>
    <div
      aria-hidden
      style={{ position: "absolute", left: -20, top: -150, fontSize: 420, fontWeight: 800, lineHeight: 1, color: ACCENT, opacity: 0.18 }}
    >
      {"\u201C"}
    </div>
    <div style={{ position: "relative", fontSize: CARD_TYPE.quote, fontWeight: 600, lineHeight: 1.25, color: STRONG, letterSpacing: -0.5 }}>
      {clipText(quote, CARD_LIMITS.quote)}
    </div>
    <div style={{ display: "flex", alignItems: "center", gap: 28, marginTop: 56, position: "relative" }}>
      <div
        data-dc-avatar
        style={{
          width: 104,
          height: 104,
          borderRadius: 52,
          background: ACCENT,
          color: "#fff",
          fontSize: 40,
          fontWeight: 700,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {initials(by)}
      </div>
      <div>
        <div style={{ fontSize: CARD_TYPE.by, fontWeight: 700, color: STRONG }}>{clipText(by, CARD_LIMITS.by)}</div>
        {role ? <div style={{ fontSize: CARD_TYPE.role, color: SOFT, marginTop: 6 }}>{clipText(role, CARD_LIMITS.role)}</div> : null}
      </div>
    </div>
  </Block>
);
