import React, { useMemo, useState } from "react";
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine
} from "recharts";
import {
  Activity, AlertTriangle, ArrowRightLeft, Bed, Droplet,
  MapPin, Pill, Users, Radio, Siren, ChevronRight, TrendingUp, TrendingDown
} from "lucide-react";

// ---------------------------------------------------------------------------
// SEED DATA — simulates 90 days of history across 5 PHCs.
// In production this comes from real PHC stock/footfall logs; here it's
// generated deterministically so the "AI" has real patterns to find.
// ---------------------------------------------------------------------------

const PHCS = [
  { id: "phc-a", name: "PHC Rampur", lat: 1, doctorsTotal: 4, bedsTotal: 12, icuTotal: 2, oxygenTotal: 8 },
  { id: "phc-b", name: "PHC Sitapur", lat: 2, doctorsTotal: 3, bedsTotal: 10, icuTotal: 1, oxygenTotal: 6 },
  { id: "phc-c", name: "CHC Bhagwanpur", lat: 3, doctorsTotal: 6, bedsTotal: 20, icuTotal: 4, oxygenTotal: 14 },
  { id: "phc-d", name: "PHC Nagla Kheda", lat: 4, doctorsTotal: 2, bedsTotal: 8, icuTotal: 1, oxygenTotal: 5 },
  { id: "phc-e", name: "PHC Chandpur", lat: 5, doctorsTotal: 3, bedsTotal: 10, icuTotal: 2, oxygenTotal: 6 },
];

const MEDICINES = ["Paracetamol", "ORS Sachets", "Dengue Test Kits", "Insulin", "Amoxicillin"];

// simple seeded PRNG so the "history" is stable across renders
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildHistory(seedOffset, baseStock, dailyUse, days = 30) {
  const rand = mulberry32(seedOffset);
  const out = [];
  let stock = baseStock;
  for (let d = 0; d < days; d++) {
    const weekday = d % 7;
    const isWeekend = weekday === 5 || weekday === 6;
    const noise = (rand() - 0.5) * dailyUse * 0.6;
    const use = dailyUse * (isWeekend ? 0.7 : 1.05) + noise;
    stock = Math.max(0, stock - use);
    // occasional resupply
    if (d % 12 === 0 && d !== 0) stock += baseStock * 0.35;
    out.push({ day: d, stock: Math.round(stock) });
  }
  return out;
}

function buildFootfall(seedOffset, days = 30, outbreakAt = 24, outbreakStrength = 0) {
  const rand = mulberry32(seedOffset);
  const out = [];
  let base = 40 + rand() * 15;
  for (let d = 0; d < days; d++) {
    const weekday = d % 7;
    const weekendDip = weekday === 5 || weekday === 6 ? 0.6 : 1;
    const festivalBump = d === 18 ? 1.5 : 1;
    const outbreak = d >= outbreakAt ? 1 + outbreakStrength * ((d - outbreakAt) / 6) : 1;
    const noise = (rand() - 0.5) * 8;
    const val = Math.max(5, Math.round(base * weekendDip * festivalBump * outbreak + noise));
    out.push({ day: d, patients: val, dengueLike: Math.round(val * (outbreak > 1 ? 0.35 : 0.06)) });
  }
  return out;
}

// naive linear-regression forecast over the trailing window — stands in for
// the Prophet/LSTM model in the full build; same interface, swap later.
function forecast(history, key, horizon = 10) {
  const n = history.length;
  const xs = history.map((_, i) => i);
  const ys = history.map((h) => h[key]);
  const xMean = xs.reduce((a, b) => a + b, 0) / n;
  const yMean = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - xMean) * (ys[i] - yMean);
    den += (xs[i] - xMean) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = yMean - slope * xMean;
  const combined = [...history.map((h) => ({ day: h.day, actual: h[key], predicted: null }))];
  for (let i = 0; i < horizon; i++) {
    const day = n + i;
    const predicted = Math.max(0, Math.round(intercept + slope * day));
    combined.push({ day, actual: null, predicted });
  }
  // bridge point so the line connects visually
  combined[n - 1].predicted = combined[n - 1].actual;
  return { series: combined, slope };
}

// ---------------------------------------------------------------------------
// BUILD THE FULL SIMULATED DATASET
// ---------------------------------------------------------------------------

function buildDataset() {
  const stockByPhcMed = {};
  PHCS.forEach((phc, pi) => {
    stockByPhcMed[phc.id] = {};
    MEDICINES.forEach((med, mi) => {
      const seed = pi * 97 + mi * 13 + 5;
      const base = 80 + ((pi + mi) % 4) * 40;
      const use = 3 + ((pi * 3 + mi) % 5);
      stockByPhcMed[phc.id][med] = buildHistory(seed, base, use);
    });
  });

  const footfallByPhc = {};
  PHCS.forEach((phc, pi) => {
    const isOutbreakSite = phc.id === "phc-b"; // Sitapur is our seeded outbreak
    footfallByPhc[phc.id] = buildFootfall(pi * 41 + 7, 30, 24, isOutbreakSite ? 1.1 : 0);
  });

  const bedsByPhc = {};
  PHCS.forEach((phc, pi) => {
    const rand = mulberry32(pi * 211 + 3);
    const occ = Math.round(phc.bedsTotal * (0.4 + rand() * 0.5));
    const icuOcc = Math.round(phc.icuTotal * (0.3 + rand() * 0.6));
    const oxygenOcc = Math.round(phc.oxygenTotal * (0.3 + rand() * 0.5));
    bedsByPhc[phc.id] = {
      bedsFree: Math.max(0, phc.bedsTotal - occ),
      icuFree: Math.max(0, phc.icuTotal - icuOcc),
      oxygenFree: Math.max(0, phc.oxygenTotal - oxygenOcc),
    };
  });

  const doctorAttendance = {};
  PHCS.forEach((phc, pi) => {
    const rand = mulberry32(pi * 331 + 9);
    const present = Math.max(0, phc.doctorsTotal - Math.round(rand() * 1.4));
    doctorAttendance[phc.id] = { present, total: phc.doctorsTotal, rate: present / phc.doctorsTotal };
  });

  return { stockByPhcMed, footfallByPhc, bedsByPhc, doctorAttendance };
}

// ---------------------------------------------------------------------------
// AI DECISION LOGIC — redistribution engine + outbreak detector
// ---------------------------------------------------------------------------

function computeRedistribution(dataset) {
  const suggestions = [];
  MEDICINES.forEach((med) => {
    const rows = PHCS.map((phc) => {
      const hist = dataset.stockByPhcMed[phc.id][med];
      const { series, slope } = forecast(hist, "stock", 10);
      const dayZeroIdx = series.findIndex((p) => p.predicted !== null && p.predicted <= 0);
      const currentStock = hist[hist.length - 1].stock;
      return { phc, currentStock, slope, daysToZero: dayZeroIdx === -1 ? null : dayZeroIdx - (hist.length - 1) };
    });
    const short = rows.filter((r) => r.daysToZero !== null && r.daysToZero <= 10).sort((a, b) => a.daysToZero - b.daysToZero);
    const surplus = rows.filter((r) => r.daysToZero === null && r.currentStock > 60).sort((a, b) => b.currentStock - a.currentStock);
    short.forEach((s) => {
      const donor = surplus.find((d) => d.phc.id !== s.phc.id);
      if (donor) {
        const qty = Math.round(Math.min(donor.currentStock * 0.3, 60));
        suggestions.push({
          medicine: med,
          from: donor.phc.name,
          to: s.phc.name,
          qty,
          urgency: s.daysToZero <= 3 ? "critical" : s.daysToZero <= 6 ? "high" : "moderate",
          daysToZero: s.daysToZero,
        });
        surplus.splice(surplus.indexOf(donor), 1);
      }
    });
  });
  return suggestions.sort((a, b) => a.daysToZero - b.daysToZero);
}

function detectOutbreaks(dataset) {
  const alerts = [];
  PHCS.forEach((phc) => {
    const series = dataset.footfallByPhc[phc.id];
    const recent = series.slice(-6).reduce((a, b) => a + b.dengueLike, 0) / 6;
    const baseline = series.slice(0, 14).reduce((a, b) => a + b.dengueLike, 0) / 14;
    const ratio = baseline === 0 ? 1 : recent / baseline;
    if (ratio >= 1.6) {
      alerts.push({
        phc: phc.name,
        ratio: ratio.toFixed(1),
        recent: Math.round(recent),
        baseline: Math.round(baseline),
      });
    }
  });
  return alerts;
}

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

const urgencyColor = {
  critical: "bg-red-500/15 text-red-300 border-red-500/40",
  high: "bg-amber-500/15 text-amber-300 border-amber-500/40",
  moderate: "bg-teal-500/15 text-teal-300 border-teal-500/40",
};

function StatCard({ icon: Icon, label, value, sub, accent }) {
  return (
    <div className="flex-1 min-w-[150px] bg-[#132420] border border-white/10 rounded-xl p-4">
      <div className="flex items-center gap-2 mb-2">
        <Icon size={16} className={accent} />
        <span className="text-xs uppercase tracking-wider text-white/50">{label}</span>
      </div>
      <div className="text-2xl font-semibold text-white">{value}</div>
      {sub && <div className="text-xs text-white/40 mt-1">{sub}</div>}
    </div>
  );
}

export default function App() {
  const dataset = useMemo(() => buildDataset(), []);
  const redistribution = useMemo(() => computeRedistribution(dataset), [dataset]);
  const outbreaks = useMemo(() => detectOutbreaks(dataset), [dataset]);

  const [selectedPhc, setSelectedPhc] = useState(PHCS[1].id);
  const [selectedMed, setSelectedMed] = useState(MEDICINES[0]);

  const stockSeries = useMemo(
    () => forecast(dataset.stockByPhcMed[selectedPhc][selectedMed], "stock", 10).series,
    [dataset, selectedPhc, selectedMed]
  );
  const footfallSeries = useMemo(
    () => forecast(dataset.footfallByPhc[selectedPhc], "patients", 10).series,
    [dataset, selectedPhc]
  );

  const activePhc = PHCS.find((p) => p.id === selectedPhc);
  const activeBeds = dataset.bedsByPhc[selectedPhc];
  const activeDoctors = dataset.doctorAttendance[selectedPhc];

  const totalBedsFree = PHCS.reduce((a, p) => a + dataset.bedsByPhc[p.id].bedsFree, 0);
  const totalIcuFree = PHCS.reduce((a, p) => a + dataset.bedsByPhc[p.id].icuFree, 0);
  const totalOxygenFree = PHCS.reduce((a, p) => a + dataset.bedsByPhc[p.id].oxygenFree, 0);

  return (
    <div className="min-h-screen bg-[#0C1714] text-white font-sans">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Inter:wght@400;500;600&display=swap');
        .font-sans { font-family: 'Inter', sans-serif; }
        .font-display { font-family: 'Space Grotesk', sans-serif; }
      `}</style>

      {/* HEADER */}
      <div className="border-b border-white/10 px-6 py-4 flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-teal-400/15 border border-teal-400/30 flex items-center justify-center">
            <Activity size={18} className="text-teal-300" />
          </div>
          <div>
            <div className="font-display font-bold text-lg leading-tight">SwasthAI</div>
            <div className="text-[11px] text-white/40 uppercase tracking-wider">District Health Command Center — Prototype</div>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-white/50">
          <Radio size={14} className="text-teal-300 animate-pulse" />
          Live simulation · seeded demo data
        </div>
      </div>

      {/* OUTBREAK BANNER */}
      {outbreaks.length > 0 && (
        <div className="bg-red-500/10 border-b border-red-500/30 px-6 py-3 flex items-center gap-3">
          <Siren size={18} className="text-red-400 shrink-0" />
          <div className="text-sm text-red-200">
            <span className="font-semibold">Outbreak signal:</span> fever-cluster reports at{" "}
            <span className="font-semibold">{outbreaks[0].phc}</span> are running{" "}
            <span className="font-semibold">{outbreaks[0].ratio}×</span> above baseline
            ({outbreaks[0].recent}/day vs {outbreaks[0].baseline}/day). District officer notified.
          </div>
        </div>
      )}

      <div className="p-6 grid grid-cols-1 xl:grid-cols-[280px_1fr] gap-6">
        {/* SIDEBAR — PHC LIST / DISTRICT PULSE */}
        <div className="space-y-3">
          <div className="text-xs uppercase tracking-wider text-white/40 px-1">District Pulse — 5 centers</div>
          {PHCS.map((phc) => {
            const beds = dataset.bedsByPhc[phc.id];
            const doc = dataset.doctorAttendance[phc.id];
            const hasOutbreak = outbreaks.some((o) => o.phc === phc.name);
            const isActive = phc.id === selectedPhc;
            const status = hasOutbreak ? "red" : doc.rate < 0.6 ? "amber" : "teal";
            const dot = { red: "bg-red-400", amber: "bg-amber-400", teal: "bg-teal-400" }[status];
            return (
              <button
                key={phc.id}
                onClick={() => setSelectedPhc(phc.id)}
                className={`w-full text-left rounded-xl border p-3 transition ${
                  isActive ? "border-teal-400/50 bg-teal-400/10" : "border-white/10 bg-[#132420] hover:border-white/20"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${dot}`} />
                    <span className="text-sm font-medium">{phc.name}</span>
                  </div>
                  <ChevronRight size={14} className="text-white/30" />
                </div>
                <div className="flex gap-3 mt-2 text-[11px] text-white/40">
                  <span>{beds.bedsFree}/{phc.bedsTotal} beds</span>
                  <span>{doc.present}/{doc.total} docs</span>
                </div>
              </button>
            );
          })}

          <div className="text-xs uppercase tracking-wider text-white/40 px-1 pt-3">District totals</div>
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-[#132420] border border-white/10 rounded-xl p-3 text-center">
              <Bed size={14} className="mx-auto text-teal-300 mb-1" />
              <div className="text-lg font-semibold">{totalBedsFree}</div>
              <div className="text-[10px] text-white/40">beds free</div>
            </div>
            <div className="bg-[#132420] border border-white/10 rounded-xl p-3 text-center">
              <Activity size={14} className="mx-auto text-amber-300 mb-1" />
              <div className="text-lg font-semibold">{totalIcuFree}</div>
              <div className="text-[10px] text-white/40">ICU free</div>
            </div>
            <div className="bg-[#132420] border border-white/10 rounded-xl p-3 text-center">
              <Droplet size={14} className="mx-auto text-sky-300 mb-1" />
              <div className="text-lg font-semibold">{totalOxygenFree}</div>
              <div className="text-[10px] text-white/40">O₂ cylinders</div>
            </div>
          </div>
        </div>

        {/* MAIN PANEL */}
        <div className="space-y-6">
          {/* stat row for selected PHC */}
          <div className="flex flex-wrap gap-3">
            <StatCard icon={Bed} label="Beds free" value={`${activeBeds.bedsFree}/${activePhc.bedsTotal}`} accent="text-teal-300" />
            <StatCard icon={Activity} label="ICU free" value={`${activeBeds.icuFree}/${activePhc.icuTotal}`} accent="text-amber-300" />
            <StatCard icon={Droplet} label="Oxygen free" value={`${activeBeds.oxygenFree}/${activePhc.oxygenTotal}`} accent="text-sky-300" />
            <StatCard
              icon={Users}
              label="Doctors present"
              value={`${activeDoctors.present}/${activeDoctors.total}`}
              sub={activeDoctors.rate < 0.6 ? "Below expected attendance" : "Normal"}
              accent={activeDoctors.rate < 0.6 ? "text-red-300" : "text-teal-300"}
            />
          </div>

          {/* stock forecast */}
          <div className="bg-[#132420] border border-white/10 rounded-xl p-5">
            <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
              <div className="flex items-center gap-2">
                <Pill size={16} className="text-teal-300" />
                <span className="font-display font-semibold">Medicine stock forecast — {activePhc.name}</span>
              </div>
              <div className="flex gap-1 flex-wrap">
                {MEDICINES.map((m) => (
                  <button
                    key={m}
                    onClick={() => setSelectedMed(m)}
                    className={`text-xs px-2.5 py-1 rounded-full border ${
                      m === selectedMed ? "border-teal-400/60 bg-teal-400/15 text-teal-200" : "border-white/10 text-white/50"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={stockSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#ffffff10" />
                <XAxis dataKey="day" stroke="#ffffff40" fontSize={11} tickFormatter={(d) => `D${d}`} />
                <YAxis stroke="#ffffff40" fontSize={11} />
                <Tooltip contentStyle={{ background: "#0C1714", border: "1px solid #ffffff20", fontSize: 12 }} />
                <ReferenceLine x={stockSeries.filter((s) => s.actual !== null).length - 1} stroke="#ffffff30" strokeDasharray="2 2" />
                <Line type="monotone" dataKey="actual" stroke="#5EEAD4" strokeWidth={2} dot={false} name="Actual stock" />
                <Line type="monotone" dataKey="predicted" stroke="#F2A93B" strokeWidth={2} strokeDasharray="5 4" dot={false} name="AI forecast" />
              </LineChart>
            </ResponsiveContainer>
            <div className="text-xs text-white/40 mt-2">Dashed line = 10-day AI forecast. Vertical marker = today.</div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* footfall forecast */}
            <div className="bg-[#132420] border border-white/10 rounded-xl p-5">
              <div className="flex items-center gap-2 mb-4">
                <TrendingUp size={16} className="text-teal-300" />
                <span className="font-display font-semibold">Patient footfall — {activePhc.name}</span>
              </div>
              <ResponsiveContainer width="100%" height={190}>
                <AreaChart data={footfallSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#ffffff10" />
                  <XAxis dataKey="day" stroke="#ffffff40" fontSize={11} tickFormatter={(d) => `D${d}`} />
                  <YAxis stroke="#ffffff40" fontSize={11} />
                  <Tooltip contentStyle={{ background: "#0C1714", border: "1px solid #ffffff20", fontSize: 12 }} />
                  <Area type="monotone" dataKey="actual" stroke="#5EEAD4" fill="#5EEAD433" strokeWidth={2} name="Actual" />
                  <Area type="monotone" dataKey="predicted" stroke="#F2A93B" fill="#F2A93B22" strokeWidth={2} strokeDasharray="5 4" name="Forecast" />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {/* redistribution engine */}
            <div className="bg-[#132420] border border-white/10 rounded-xl p-5">
              <div className="flex items-center gap-2 mb-4">
                <ArrowRightLeft size={16} className="text-amber-300" />
                <span className="font-display font-semibold">AI Redistribution Engine</span>
              </div>
              <div className="space-y-2 max-h-[190px] overflow-y-auto pr-1">
                {redistribution.length === 0 && (
                  <div className="text-sm text-white/40">No transfers needed right now — all centers within safe range.</div>
                )}
                {redistribution.slice(0, 6).map((r, i) => (
                  <div key={i} className={`border rounded-lg px-3 py-2 text-xs ${urgencyColor[r.urgency]}`}>
                    <div className="flex justify-between items-center">
                      <span className="font-semibold">{r.medicine}</span>
                      <span className="uppercase tracking-wide text-[10px]">{r.urgency} · {r.daysToZero}d left</span>
                    </div>
                    <div className="mt-1 flex items-center gap-1 text-white/70">
                      Move <span className="font-semibold">{r.qty} units</span> from {r.from} <ArrowRightLeft size={10} /> {r.to}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* outbreak table */}
          <div className="bg-[#132420] border border-white/10 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-4">
              <AlertTriangle size={16} className="text-red-300" />
              <span className="font-display font-semibold">Outbreak detection — district scan</span>
            </div>
            {outbreaks.length === 0 ? (
              <div className="text-sm text-white/40">All centers within normal fever/dengue-symptom baselines.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {outbreaks.map((o, i) => (
                  <div key={i} className="border border-red-500/30 bg-red-500/10 rounded-lg p-3 text-sm">
                    <div className="flex justify-between items-center">
                      <span className="font-semibold text-red-200">{o.phc}</span>
                      <span className="text-red-300 flex items-center gap-1 text-xs"><TrendingUp size={12} /> {o.ratio}× baseline</span>
                    </div>
                    <div className="text-white/50 text-xs mt-1">{o.recent} cases/day vs {o.baseline} normal — district officer alert queued</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}