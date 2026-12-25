import { config } from "../config.js";
import { fallbackCommentary } from "../lib/cricket.js";

const ABUSE_PATTERNS = [
  /\b(kill yourself|kys)\b/i,
  /\b(idiot|stupid|moron|dumbass)\b/i,
  /\b(fuck|shit|bitch|bastard|asshole)\b/i,
  /\b(rape|nazi)\b/i,
];

async function groqChat(messages, { temperature = 0.3, maxTokens = 180 } = {}) {
  if (!config.groqApiKey) return null;
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.groqApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.groqModel,
      temperature,
      max_tokens: maxTokens,
      messages,
    }),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Groq error ${response.status}: ${text.slice(0, 180)}`);
  }
  const data = await response.json();
  return data.choices?.[0]?.message?.content?.trim() || null;
}

export function localModeration(text) {
  return ABUSE_PATTERNS.some((pattern) => pattern.test(text));
}

export async function moderateChat(text) {
  if (localModeration(text)) {
    return { allowed: false, reason: "Message blocked by moderation" };
  }
  try {
    const verdict = await groqChat(
      [
        {
          role: "system",
          content:
            "You moderate live cricket fan chat. Reply with JSON only: {\"allowed\":true} or {\"allowed\":false,\"reason\":\"...\"}. Block abuse, hate, threats, sexual content, and harassment. Allow cricket banter.",
        },
        { role: "user", content: text },
      ],
      { temperature: 0, maxTokens: 80 }
    );
    if (!verdict) return { allowed: true };
    const parsed = JSON.parse(verdict.replace(/```json|```/g, "").trim());
    return { allowed: parsed.allowed !== false, reason: parsed.reason || "Message blocked by moderation" };
  } catch {
    return { allowed: !localModeration(text) };
  }
}

export async function generateCommentary(ball, scoreboard) {
  const fallback = fallbackCommentary(ball, scoreboard);
  try {
    const line = await groqChat(
      [
        {
          role: "system",
          content:
            "Write one short cricket commentary sentence using only the provided ball and scoreboard JSON. Do not invent players, scores, or events. No hashtags.",
        },
        {
          role: "user",
          content: JSON.stringify({
            batter: ball.batter,
            bowler: ball.bowler,
            runs: ball.runs,
            batRuns: ball.batRuns,
            extraType: ball.extraType,
            wicket: ball.wicket,
            wicketType: ball.wicketType,
            scoreboard,
          }),
        },
      ],
      { temperature: 0.5, maxTokens: 60 }
    );
    return line || fallback;
  } catch {
    return fallback;
  }
}

function numbersIn(text) {
  return [...String(text).matchAll(/\d+(?:\.\d+)?/g)].map((match) => match[0]);
}

export function answerFromFacts(question, facts) {
  const q = question.toLowerCase();
  if (q.includes("top scorer") || q.includes("highest") || q.includes("most runs")) {
    if (!facts.topScorer) return "I cannot answer that from the stored match data yet.";
    return `${facts.topScorer.name} is the top scorer with ${facts.topScorer.runs} runs.`;
  }
  if (q.includes("score") || q.includes("runs") || q.includes("wicket")) {
    return `${facts.battingTeam} are ${facts.runs}/${facts.wickets} after ${facts.overs} overs, run rate ${facts.runRate}.`;
  }
  if (q.includes("run rate") || q.includes("runrate")) {
    return `The current run rate is ${facts.runRate}.`;
  }
  if (q.includes("last ball") || q.includes("previous ball")) {
    if (!facts.lastBall) return "No ball has been bowled yet.";
    return `The last ball was ${facts.lastBall.batter} vs ${facts.lastBall.bowler}: ${facts.lastBall.runs} run(s).`;
  }
  return null;
}

export function groundedGuard(answer, facts) {
  const allowed = new Set(numbersIn(JSON.stringify(facts)));
  const invented = numbersIn(answer).filter((value) => !allowed.has(value));
  return invented.length === 0;
}

export async function askMatch(question, facts) {
  const fallback = answerFromFacts(question, facts);
  try {
    const answer = await groqChat(
      [
        {
          role: "system",
          content:
            "Answer only from the FACTS JSON. Never invent a number, player, or event. If the facts cannot answer, say you cannot answer from the stored match data. Keep it to 2 sentences.",
        },
        { role: "user", content: `FACTS:\n${JSON.stringify(facts)}\n\nQUESTION: ${question}` },
      ],
      { temperature: 0, maxTokens: 140 }
    );
    if (answer && groundedGuard(answer, facts)) return answer;
    if (fallback) return fallback;
    return "I cannot answer that from the stored match data.";
  } catch {
    return fallback || "I cannot answer that from the stored match data.";
  }
}

export async function summarizeInnings(facts) {
  const fallback = {
    summary: `${facts.battingTeam} finished on ${facts.runs}/${facts.wickets} in ${facts.overs} overs.`,
    highlights: [
      facts.topScorer ? `${facts.topScorer.name} scored ${facts.topScorer.runs}` : "No batting data",
      `Wickets lost: ${facts.wickets}`,
      `Run rate: ${facts.runRate}`,
    ],
  };
  try {
    const raw = await groqChat(
      [
        {
          role: "system",
          content:
            "Return JSON only: {\"summary\":\"...\",\"highlights\":[\"...\",\"...\",\"...\"]}. Use only FACTS. Do not invent numbers.",
        },
        { role: "user", content: JSON.stringify(facts) },
      ],
      { temperature: 0.2, maxTokens: 220 }
    );
    if (!raw) return fallback;
    const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
    if (!parsed.summary || !Array.isArray(parsed.highlights) || parsed.highlights.length < 3) return fallback;
    if (!groundedGuard(`${parsed.summary} ${parsed.highlights.join(" ")}`, facts)) return fallback;
    return { summary: parsed.summary, highlights: parsed.highlights.slice(0, 3) };
  } catch {
    return fallback;
  }
}
