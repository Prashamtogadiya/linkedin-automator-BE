# Social Launch Copy — LinkedIn AI Automator

> Attach: GitHub link + 2–3 product screenshots (dashboard, live post preview, a generated carousel/infographic).
> Tip: On LinkedIn, line 1 is everything — it's the only line shown before "see more". Post the GitHub link as the **first comment**, not the body (LinkedIn suppresses reach on posts with outbound links).

---

## LinkedIn Post

I got tired of the "post consistently on LinkedIn" advice — so I built a system that actually does it.

Meet **LinkedIn AI Automator**: an end-to-end content engine that takes a raw idea and ships a polished, on-brand post — copy, visuals, and scheduling included.

Most "AI post generators" are a single prompt wrapped in a text box. This isn't that. Here's what's under the hood 👇

𝗖𝗼𝗻𝘁𝗲𝗻𝘁 𝘁𝗵𝗮𝘁 𝗱𝗼𝗲𝘀𝗻'𝘁 𝗿𝗲𝗮𝗱 𝗹𝗶𝗸𝗲 𝗔𝗜
→ A 3-pass pipeline — write → self-critique → humanize — instead of one lazy generation call.
→ Post type (how-to, hot-take, story, listicle) actually reshapes the structure, not just the words.
→ Hard grounding + anti-fabrication rules so it never invents fake stats, benchmarks, or company names.

𝗩𝗶𝘀𝘂𝗮𝗹𝘀 𝗴𝗲𝗻𝗲𝗿𝗮𝘁𝗲𝗱, 𝗻𝗼𝘁 𝘀𝘁𝗼𝗰𝗸-𝗽𝗵𝗼𝘁𝗼'𝗱
→ Diffusion models can't render readable text or clean diagrams — so the model writes a full **SVG infographic** that's rasterized to a crisp PNG. Real titles, real diagrams, real data callouts.
→ Multi-slide **carousels / PDF document posts** — LinkedIn's highest-reach format — with themeable gradient decks.
→ Images stored on Google Drive via OAuth instead of bloating the database with megabytes of base64.

𝗔𝘂𝘁𝗼𝗺𝗮𝘁𝗶𝗼𝗻 𝘁𝗵𝗮𝘁 𝗲𝗮𝗿𝗻𝘀 𝘁𝗵𝗲 𝗻𝗮𝗺𝗲
→ **Auto-pilot**: picks a trending topic → generates → schedules on a cadence, with an optional approval gate.
→ Cron-based scheduling + a queue with retry/backoff on transient publish failures.
→ Live in-feed preview so you see the exact truncation and "see more" fold before you hit publish.

𝗧𝗵𝗲 𝗲𝗻𝗴𝗶𝗻𝗲𝗲𝗿𝗶𝗻𝗴 𝗰𝗮𝗹𝗹𝘀 𝗜'𝗺 𝗽𝗿𝗼𝘂𝗱 𝗼𝗳
→ Every AI call's token usage is priced per-model and tracked to the token — real cost visibility per post and per month.
→ Skipped the LangChain wrapper for Anthropic and went direct to the REST API after the wrapper kept injecting a sampling param the newer models reject. Sometimes the fix is fewer abstractions.
→ A dedicated render worker + pool so heavy SVG→PNG rasterization never blocks the API.

Stack: Next.js · Express · MongoDB · LinkedIn OAuth · Claude · Google Drive API.

This started as a "make my own posting easier" weekend itch and turned into a genuine product. Building it taught me more about pipelines, cost accounting, and third-party API reality than any tutorial could.

Code's open — link in the comments. Feedback from anyone who's shipped LLM products is genuinely welcome. 🙏

#BuildInPublic #AI #SoftwareEngineering #FullStack #LLM #NextJS #NodeJS

---

## Twitter / X Thread

**1/**
I was tired of "just post consistently on LinkedIn."

So I built a system that does it for me — idea → polished post → visuals → scheduled — end to end.

Not a prompt in a text box. A real content pipeline.

Here's how it works 🧵👇
[attach hero screenshot]

**2/**
Most "AI post generators" = one generation call and a hope.

Mine runs a 3-pass pipeline:
• write
• self-critique
• humanize

The chosen post type (how-to / hot-take / story) actually reshapes the structure — not just swaps a few words.

**3/**
The part I'm most opinionated about: grounding.

Hard anti-fabrication rules mean it won't invent fake stats, benchmarks, or company names to sound impressive.

Confident-sounding nonsense is the #1 way AI content gets you caught. Killed it at the prompt level.

**4/**
Visuals were the fun problem.

Diffusion models CAN'T render readable text or clean diagrams.

So instead the model writes a full SVG infographic → rasterized to a crisp PNG.

Real titles. Real diagrams. Real data callouts. Not stock-photo mush.
[attach infographic image]

**5/**
It also generates multi-slide carousels / PDF document posts — LinkedIn's highest-reach format — with themeable gradient decks.

Images live on Google Drive via OAuth, not stuffed into the DB as megabytes of base64.
[attach carousel image]

**6/**
The "automator" part earns its name:

Auto-pilot picks a trending topic → generates → schedules on a cadence, with an optional approval gate.

Cron scheduling + a job queue with retry/backoff on flaky publish calls.

**7/**
Engineering call I'm proud of:

Every AI call's token usage is priced per-model and tracked to the token — exact cost per post and per month.

Building AI products without cost visibility is how you get a surprise bill.

**8/**
A debugging war story:

The LangChain Anthropic wrapper kept injecting a sampling param newer Claude models reject with a 400.

Fix: drop the abstraction, call the REST API directly.

Sometimes the senior move is fewer layers, not more.

**9/**
Stack:
• Next.js (frontend)
• Express + MongoDB (backend)
• LinkedIn OAuth
• Claude for generation
• Google Drive API for media
• Dedicated render worker so SVG→PNG never blocks the API

**10/**
Started as a weekend itch to make my own posting easier. Became a genuine product.

Code's open 👇 — feedback from anyone shipping LLM products very welcome.

[GitHub link]

#buildinpublic #AI #LLM #webdev
