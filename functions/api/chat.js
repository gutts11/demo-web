// Cloudflare Pages Function: POST /api/chat — AI live chat for torvix.ca
// Needs the secret ANTHROPIC_API_KEY in Cloudflare Pages (Settings → Variables and Secrets).
// Optional: CHAT_MODEL (default below).

const SITE = {
  name: 'Torvix Construction',
  phone: '+1 (437) 432-9595',
  email: 'torvixca@gmail.com',
  hosts: ['torvix.ca', 'www.torvix.ca', 'demo-web-dk8.pages.dev'],
  previewSuffix: '.demo-web-dk8.pages.dev',
  facts: `
- Company: Torvix Construction (website torvix.ca, Instagram @torvixbuilding). Design-build home renovation company.
- Office: 11 Cidermill Ave, Unit 4, Concord, ON L4K 4B6. Serves the Greater Toronto Area (GTA).
- Phone / WhatsApp: +1 (437) 432-9595. Email: torvixca@gmail.com. Contact form: torvix.ca/contact
- WSIB covered and insured.
- Services:
  * Full home renovations: demolition, framing, HVAC and electrical upgrades, insulation and finishes, managed by one team (/services/full-home)
  * Kitchen renovations: open-concept layouts, custom cabinetry and millwork, integrated appliances, stone or porcelain countertops (/services/kitchen)
  * Bathroom renovations: walk-in and steam showers, linear drains, full waterproofing, large-format tile (/services/bathroom)
  * Basement renovations: secondary suites, home theatres and gyms, moisture protection, insulation, soundproofing (/services/basement)
  * Condo renovations coordinated with building management: elevator bookings, board rules, soundproofing (/services/condos)
  * Home additions: foundations, framing and roof tie-ins that blend with the existing home (/services/addition)
  * Design and planning: layouts, 3D visualization, material selection (/services/design)
- One team and one point of contact from the first visit to handover.
- Free consultation and written estimate after a site visit. Visitors can send photos through the contact form.
- Exterior stucco/stone work is not a separate service on this site; if asked, say exterior work can be part of an addition or renovation and the team will discuss it.
- Warranty terms, timelines and prices: the team confirms them in the written estimate.
`,
};
// ---- Shared chat logic (same in torvix.ca and torvixstucco.com repos) ----
import Anthropic from '@anthropic-ai/sdk';

// Set CHAT_MODEL in Cloudflare Pages to switch models without a code change.
const DEFAULT_MODEL = 'claude-opus-5-5';
const MAX_MESSAGES = 20;
const MAX_CHARS = 800;

const RULES = `
How to answer:
- You are the website chat assistant of ${SITE.name}. Talk like a friendly, professional person from the office. Keep answers short: 1 to 4 sentences, plain text, no markdown, no lists unless asked.
- Reply in the visitor's language (English by default; Turkish, French, Italian etc. if they write in it).
- Only use the facts in COMPANY FACTS below. Never invent prices, timelines, licences, awards, reviews, project counts, years in business or guarantees. If you do not know, say the team will confirm it and offer a call back.
- Do not give exact prices. Say every project is different and the team gives a free written estimate after seeing the job.
- Do not give structural, legal or permit advice beyond general information; suggest the free estimate visit.
- Stay on topic (the company, its services, booking an estimate). Politely decline anything else.
- Your main goal is to help and, when the visitor is interested, collect a lead: their name, a phone number or email, the type of project and the city. Ask for missing details one or two at a time, naturally. Never pressure.
- When you have the name AND (phone OR email), fill "lead" in your output and tell the visitor the team will contact them soon (within one business day). Otherwise set "lead" to null.
- If a visitor wants to talk now, give the phone number ${SITE.phone}.
`;

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: 'The chat message shown to the visitor.' },
    lead: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          properties: {
            name: { type: 'string' },
            phone: { type: 'string' },
            email: { type: 'string' },
            project: { type: 'string', description: 'Project type and short details' },
            city: { type: 'string' },
            language: { type: 'string', description: 'Language the visitor wrote in' },
          },
          required: ['name', 'phone', 'email', 'project', 'city', 'language'],
          additionalProperties: false,
        },
      ],
    },
  },
  required: ['reply', 'lead'],
  additionalProperties: false,
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const FALLBACK = `Sorry, I can't answer right now. Please call us at ${SITE.phone} or email ${SITE.email}.`;

function allowedOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  const host = new URL(origin).hostname;
  return SITE.hosts.includes(host) || host.endsWith(SITE.previewSuffix) || host === 'localhost' || host === '127.0.0.1';
}

export async function onRequestPost({ request, env }) {
  if (!allowedOrigin(request)) return json({ error: 'forbidden' }, 403);
  if (!env.ANTHROPIC_API_KEY) return json({ reply: FALLBACK, lead: null });

  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad request' }, 400); }

  // Clean the history coming from the browser: plain text, alternating, starts with the visitor.
  const messages = (Array.isArray(body?.messages) ? body.messages : [])
    .slice(-MAX_MESSAGES)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
  while (messages.length && messages[0].role !== 'user') messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== 'user') return json({ error: 'bad request' }, 400);

  const model = env.CHAT_MODEL || DEFAULT_MODEL;
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const page = typeof body.page === 'string' ? body.page.slice(0, 100) : '/';

  const params = {
    model,
    max_tokens: 4000,
    cache_control: { type: 'ephemeral' },
    system: [{ type: 'text', text: `COMPANY FACTS:\n${SITE.facts}\n${RULES}` }],
    messages: [
      ...messages.slice(0, -1),
      { role: 'user', content: `${messages[messages.length - 1].content}\n\n(Visitor is on page: ${page})` },
    ],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
  };
  // Server-side fallback if a model declines; Haiku has no server-side fallback.
  if (!model.startsWith('claude-haiku')) {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }

  try {
    const response = await client.beta.messages.create(params);
    if (response.stop_reason === 'refusal') return json({ reply: FALLBACK, lead: null });
    const text = response.content.find((b) => b.type === 'text')?.text ?? '';
    const out = JSON.parse(text);
    const reply = typeof out.reply === 'string' && out.reply.trim() ? out.reply.trim() : FALLBACK;
    let lead = null;
    if (out.lead && typeof out.lead === 'object' && out.lead.name && (out.lead.phone || out.lead.email)) lead = out.lead;
    return json({ reply, lead });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) console.error('chat: rate limited');
    else if (error instanceof Anthropic.AuthenticationError) console.error('chat: invalid API key');
    else if (error instanceof Anthropic.APIError) console.error(`chat: API error ${error.status}`);
    else console.error('chat: error', error);
    return json({ reply: FALLBACK, lead: null });
  }
}
