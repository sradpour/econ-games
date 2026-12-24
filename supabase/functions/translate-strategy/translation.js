// Reads the AI translator's answer. Plain JavaScript without imports, so the tests can run it too.

// Models send "a short numbered list" as one text or as a real list, sometimes of small objects. Students need it either way.
const text = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? Object.values(v).map(text).filter(Boolean).join(' ') : String(v)).trim();
const list = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [v]).map(text).filter(Boolean);

/** The model's answer → { code, explanation, assumptions }. Throws if there is no usable program in it. */
export function readTranslation(out) {
  const p = JSON.parse(out.trim().replace(/^```(json)?/i, '').replace(/```$/, '').trim());
  if (typeof p?.code !== 'string' || !p.code.includes('function strategy')) throw new Error('no function');
  const steps = list(p.explanation);
  const explanation = steps.length > 1 && !steps.every((s) => /^\d+[.)]/.test(s)) ? steps.map((s, i) => `${i + 1}. ${s.replace(/^[-*•]\s*/, '')}`) : steps;
  return { code: p.code, explanation: explanation.join('\n'), assumptions: list(p.assumptions) };
}
