// The real Claude client, for the site's server only.
//
// The key has its own name, RESEARCH_AI_KEY, not ANTHROPIC_API_KEY, so Claude
// Code never picks it up as its own login. "server-only" makes the build fail
// if this file is ever pulled into browser code, where the key would leak.
// Scripts build their own client the same way (scripts/ai-sample.mjs).

import "server-only";
import Anthropic from "@anthropic-ai/sdk";

export function claudeClient(): Anthropic {
  const apiKey = process.env.RESEARCH_AI_KEY;
  if (!apiKey) {
    throw new Error(
      "The RESEARCH_AI_KEY setting is missing, so no AI piece can be written. Add it as an environment variable (on Vercel: a Sensitive environment variable).",
    );
  }
  return new Anthropic({ apiKey });
}
