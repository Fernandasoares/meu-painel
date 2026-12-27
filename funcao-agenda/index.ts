// Lê a agenda da própria pessoa pelo endereço iCal que ela salvou e guarda os próximos 60 dias na conta dela.
import ICAL from "npm:ical.js@2.1.0";
const U = Deno.env.get("SUPABASE_URL")!, A = Deno.env.get("SUPABASE_ANON_KEY")!;
const H = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const J = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...H, "Content-Type": "application/json" } });
const OK = /^https:\/\/calendar\.google\.com\/calendar\/ical\/[^/?#]+\/(private-[a-z0-9]+|public)\/(basic|full)\.ics$/i;
const Z = "America/Sao_Paulo";
const dia = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: Z, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const hora = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: Z, hour: "2-digit", minute: "2-digit" }).format(d);
// deno-lint-ignore no-explicit-any
type Any = any;
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: H });
  if (req.method !== "POST") return J({ erro: "metodo" }, 405);
  const auth = req.headers.get("authorization") ?? "";
  const h = { apikey: A, Authorization: auth, "Content-Type": "application/json" };
  const me = await fetch(`${U}/auth/v1/user`, { headers: h });
  if (!me.ok) return J({ erro: "entre" }, 401);
  const id = (await me.json()).id;
  const L = await (await fetch(`${U}/rest/v1/docs?select=data&path=eq.agenda_links`, { headers: h })).json();
  const links = (Array.isArray(L?.[0]?.data?.links) ? L[0].data.links : []).filter((x: unknown) => typeof x === "string" && OK.test(x)).slice(0, 6);
  if (!links.length) return J({ erro: "sem_link" }, 400);
  const de = Date.now() - 7 * 864e5, ate = Date.now() + 60 * 864e5, days: Record<string, { h: string; t: string }[]> = {};
  const add = (d: string, hh: string, t: string) => { const l = days[d] ??= []; if (l.length < 40 && !l.some((x) => x.h === hh && x.t === t)) l.push({ h: hh, t }); };
  let lidas = 0;
  for (const u of links) {
    try {
      const r = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(15000) });
      if (!r.ok) continue;
      const txt = await r.text();
      if (txt.length > 12e6) continue;
      const c = new ICAL.Component(ICAL.parse(txt));
      for (const z of c.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(new ICAL.Timezone(z));
      const ev = c.getAllSubcomponents("vevent").map((v: Any) => new ICAL.Event(v));
      const ex: Record<string, Any[]> = {};
      for (const e of ev) if (e.isRecurrenceException()) (ex[e.uid] ??= []).push(e);
      const por = (s: Any, f: Any, t: string) => {
        if (s.isDate) {
          const a = Date.parse(s.toString() + "T12:00:00Z"), b = f ? Date.parse(f.toString() + "T12:00:00Z") : a + 864e5;
          for (let x = a, n = 0; (x < b || x === a) && n < 70; x += 864e5, n++) if (x >= de && x <= ate) add(new Date(x).toISOString().slice(0, 10), "", t);
        } else { const d = s.toJSDate(); if (+d >= de && +d <= ate) add(dia(d), hora(d), t); }
      };
      for (const e of ev) {
        if (e.component.getFirstPropertyValue("status") === "CANCELLED") continue;
        const t = String(e.summary || "Sem título").slice(0, 120);
        if (e.isRecurrenceException()) { por(e.startDate, e.endDate, t); continue; }
        if (!e.isRecurring()) { por(e.startDate, e.endDate, t); continue; }
        const trocas = new Set((ex[e.uid] ?? []).map((x) => x.recurrenceId.toString()));
        const it = e.iterator();
        for (let n = 0, o; n < 8000 && (o = it.next()); n++) {
          const ms = +o.toJSDate();
          if (ms > ate + 864e5) break;
          if (ms < de - 40 * 864e5 || trocas.has(o.toString())) continue;
          const f = o.clone(); f.addDuration(e.duration); por(o, f, t);
        }
      }
      lidas++;
    } catch (e) { console.error("agenda", (e as Error).name); }
  }
  if (!lidas) return J({ erro: "nao_abriu" }, 502);
  for (const d in days) days[d].sort((a, b) => a.h.localeCompare(b.h));
  const s = await fetch(`${U}/rest/v1/docs?on_conflict=user_id,path`, { method: "POST", headers: { ...h, Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ user_id: id, path: "agenda", data: { at: Date.now(), days } }) });
  return s.ok ? J({ ok: true, lidas, dias: Object.keys(days).length }) : J({ erro: "salvar" }, 500);
});
