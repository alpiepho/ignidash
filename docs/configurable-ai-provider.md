# Configurable AI Provider

This document describes how to refactor Ignidash's AI integration so it can be configured for any OpenAI-compatible endpoint — including local [Ollama](https://ollama.com/) instances, LM Studio, OpenRouter, or standard OpenAI — instead of being hard-wired to Azure OpenAI.

---

## Current State

Everything AI-related routes through `convex/use_openai.ts`. It has two problems:

1. **Hard-coded provider:** Uses `AzureOpenAI` from the `openai` SDK with Azure-specific constructor arguments (`endpoint`, `deployment`, `apiVersion`).
2. **Hard-coded model names:** Deployment names `gpt-5.2-chat` and `gpt-5.2` are baked into both the client constructor and the `model:` field of each API call.

```ts
// convex/use_openai.ts (current)
openaiChat = new AzureOpenAI({
  endpoint,
  apiKey,
  deployment: 'gpt-5.2-chat',   // ← hard-coded
  apiVersion: '2024-04-01-preview',
});
// ...
stream = await openaiChat.chat.completions.create({
  model: 'gpt-5.2-chat',         // ← hard-coded again
```

---

## Why This Works Out Easily

Ollama exposes an **OpenAI-compatible REST API** at `http://<host>:11434/v1`. The `openai` npm package (which is already a dependency via `AzureOpenAI`) has a base `OpenAI` class that accepts a `baseURL` and an `apiKey`. Switching providers is a matter of choosing which client class to instantiate — the streaming logic, token counting, and error handling code stays unchanged.

`AzureOpenAI` is a subclass of `OpenAI`, and `OpenAI.APIError` is the base error class for both, so catch blocks don't need to change either.

---

## New Environment Variables

### For all providers

| Variable            | Purpose                               | Example                        |
| ------------------- | ------------------------------------- | ------------------------------ |
| `AI_PROVIDER`       | Selects the provider adapter          | `azure` \| `openai-compatible` |
| `AI_CHAT_MODEL`     | Model name for AI chat                | `gpt-oss:20b`                  |
| `AI_INSIGHTS_MODEL` | Model name for AI insights generation | `gpt-oss:20b`                  |

### For `AI_PROVIDER=openai-compatible` (Ollama, LM Studio, OpenRouter, …)

| Variable      | Purpose                                                                 | Example                        |
| ------------- | ----------------------------------------------------------------------- | ------------------------------ |
| `AI_BASE_URL` | Full base URL of the OpenAI-compatible endpoint                         | `http://192.168.1.50:11434/v1` |
| `AI_API_KEY`  | API key (use any non-empty string for providers that don't require one) | `ollama`                       |

### For `AI_PROVIDER=azure` (existing behavior)

| Variable            | Purpose                                                       |
| ------------------- | ------------------------------------------------------------- |
| `OPENAI_API_KEY`    | Azure OpenAI resource key (unchanged)                         |
| `OPENAI_ENDPOINT`   | Azure OpenAI resource endpoint (unchanged)                    |
| `AI_CHAT_MODEL`     | Deployment name for chat (replaces hard-coded `gpt-5.2-chat`) |
| `AI_INSIGHTS_MODEL` | Deployment name for insights (replaces hard-coded `gpt-5.2`)  |

> **Backward compatibility:** If `AI_PROVIDER` is unset, the code falls back to `azure` so existing deployments keep working without any `.env` changes beyond adding `AI_CHAT_MODEL` and `AI_INSIGHTS_MODEL`.

---

## Updated `.env.selfhost.example`

```dotenv
# ============================================
# AI FEATURES (Optional)
# ============================================
# Provider: "azure" (default) or "openai-compatible" (Ollama, LM Studio, etc.)
AI_PROVIDER=openai-compatible

# Model names (required for both providers)
AI_CHAT_MODEL=gpt-oss:20b
AI_INSIGHTS_MODEL=gpt-oss:20b

# --- openai-compatible provider (Ollama, LM Studio, OpenRouter, etc.) ---
# Base URL of the OpenAI-compatible endpoint
AI_BASE_URL=http://192.168.1.50:11434/v1
# API key — use any non-empty string for providers that don't require one
AI_API_KEY=ollama

# --- Azure provider ---
# Uncomment and set these if using AI_PROVIDER=azure
# OPENAI_API_KEY=
# OPENAI_ENDPOINT=
```

## Updated `.env.cloud.example`

```dotenv
# ============================================
# AI FEATURES (Optional - Azure OpenAI)
# ============================================
# Provider: "azure" (default) or "openai-compatible"
AI_PROVIDER=azure

# Model / deployment names
AI_CHAT_MODEL=gpt-5.2-chat
AI_INSIGHTS_MODEL=gpt-5.2

# Azure credentials
OPENAI_API_KEY=
OPENAI_ENDPOINT=
```

---

## Changes to `convex/use_openai.ts`

This is the only file that needs code changes. The full rewrite is below, with comments explaining each decision.

```ts
'use node';

import { ConvexError } from 'convex/values';
import { OpenAI, AzureOpenAI } from 'openai'; // import both; AzureOpenAI extends OpenAI
import { internalAction } from './_generated/server';
import type { Id, Doc } from './_generated/dataModel';
import { internal } from './_generated/api';
import type { SubscriptionType } from './utils/ai_utils';

// ── Provider factory ────────────────────────────────────────────────────────
//
// Returns an OpenAI-compatible client and the resolved model names.
// Azure uses AzureOpenAI (subclass of OpenAI).
// Every other provider uses the base OpenAI class with a custom baseURL.

function createClients(): {
  chatClient: OpenAI | null;
  insightsClient: OpenAI | null;
  chatModel: string;
  insightsModel: string;
} {
  const provider = process.env.AI_PROVIDER ?? 'azure';
  const chatModel = process.env.AI_CHAT_MODEL ?? 'gpt-5.2-chat';
  const insightsModel = process.env.AI_INSIGHTS_MODEL ?? 'gpt-5.2';

  if (provider === 'azure') {
    const apiKey = process.env.OPENAI_API_KEY;
    const endpoint = process.env.OPENAI_ENDPOINT;
    if (!apiKey || !endpoint) return { chatClient: null, insightsClient: null, chatModel, insightsModel };

    const chatClient = new AzureOpenAI({
      endpoint,
      apiKey,
      deployment: chatModel,
      apiVersion: '2024-04-01-preview',
    });
    const insightsClient = new AzureOpenAI({
      endpoint,
      apiKey,
      deployment: insightsModel,
      apiVersion: '2024-12-01-preview',
    });
    return { chatClient, insightsClient, chatModel, insightsModel };
  }

  // openai-compatible: Ollama, LM Studio, OpenRouter, standard OpenAI, etc.
  const baseURL = process.env.AI_BASE_URL;
  const apiKey = process.env.AI_API_KEY ?? 'dummy'; // Ollama ignores this; OpenAI requires it
  if (!baseURL) return { chatClient: null, insightsClient: null, chatModel, insightsModel };

  const client = new OpenAI({ baseURL, apiKey });
  return { chatClient: client, insightsClient: client, chatModel, insightsModel };
}

const { chatClient, insightsClient, chatModel, insightsModel } = createClients();

// ── streamChat ───────────────────────────────────────────────────────────────

type StreamChatParams = {
  userId: string;
  messages: Doc<'messages'>[];
  assistantMessageId: Id<'messages'>;
  systemPrompt: string;
  subscriptionStartTime: number;
  subscriptionType: SubscriptionType;
};

export const streamChat = internalAction({
  handler: async (
    ctx,
    { userId, messages, assistantMessageId, systemPrompt, subscriptionStartTime, subscriptionType }: StreamChatParams
  ) => {
    if (!chatClient) {
      const errorMessage = 'AI is not configured. Set AI_PROVIDER and the required credentials in your environment variables.';
      console.error(errorMessage);
      await ctx.runMutation(internal.messages.setBody, { messageId: assistantMessageId, body: errorMessage, isLoading: false });
      throw new ConvexError(errorMessage);
    }

    const hasBody = (msg: Doc<'messages'>): msg is Doc<'messages'> & { body: string } => msg.body !== undefined;

    try {
      const stream = await chatClient.chat.completions.create({
        model: chatModel,
        messages: [
          { role: 'system', content: systemPrompt },
          ...messages.filter(hasBody).map((msg) => ({ role: msg.author, content: msg.body })),
        ],
        stream: true,
        stream_options: { include_usage: true },
        max_completion_tokens: 1024,
      });

      let body = '';
      let lastWriteTime = Date.now();

      for await (const part of stream) {
        if (part.choices.length > 0) {
          const choice = part.choices[0];

          // content_filter is Azure-specific; skip gracefully on other providers
          if (choice.finish_reason === 'content_filter') {
            body += '\n\n**[Response was cut short by content filter]**';
          }

          if (choice.delta.content) {
            body += choice.delta.content;
            if (Date.now() - lastWriteTime > 1000) {
              await ctx.runMutation(internal.messages.setBody, { messageId: assistantMessageId, body });
              lastWriteTime = Date.now();
            }
          }
        }

        // usage may be null for providers that don't support stream_options.include_usage
        if (part.usage) {
          await ctx.runMutation(internal.messages.setUsage, {
            messageId: assistantMessageId,
            userId,
            inputTokens: part.usage.prompt_tokens,
            outputTokens: part.usage.completion_tokens,
            totalTokens: part.usage.total_tokens,
            subscriptionStartTime,
            subscriptionType,
          });
        }
      }

      await ctx.runMutation(internal.messages.setBody, { messageId: assistantMessageId, body, isLoading: false });
    } catch (error) {
      // OpenAI.APIError is the base class for both OpenAI and AzureOpenAI errors
      if (error instanceof OpenAI.APIError) {
        console.error(error);
        await ctx.runMutation(internal.messages.setBody, {
          messageId: assistantMessageId,
          body: `An unexpected error occurred: ${error.message}.`,
          isLoading: false,
        });
      } else {
        await ctx.runMutation(internal.messages.setBody, {
          messageId: assistantMessageId,
          body: 'An unexpected error occurred. Please try again later.',
          isLoading: false,
        });
        throw error;
      }
    }
  },
});

// ── streamInsights ───────────────────────────────────────────────────────────

type StreamInsightsParams = {
  userId: string;
  insightId: Id<'insights'>;
  systemPrompt: string;
  subscriptionStartTime: number;
  subscriptionType: SubscriptionType;
};

export const streamInsights = internalAction({
  handler: async (ctx, { userId, insightId, systemPrompt, subscriptionStartTime, subscriptionType }: StreamInsightsParams) => {
    if (!insightsClient) {
      const errorMessage = 'AI is not configured. Set AI_PROVIDER and the required credentials in your environment variables.';
      console.error(errorMessage);
      await ctx.runMutation(internal.insights.setContent, { insightId, content: errorMessage, isLoading: false });
      throw new ConvexError(errorMessage);
    }

    try {
      const stream = await insightsClient.chat.completions.create({
        model: insightsModel,
        messages: [{ role: 'system', content: systemPrompt }],
        stream: true,
        stream_options: { include_usage: true },
        max_completion_tokens: 8192,
      });

      let content = '';
      let lastWriteTime = Date.now();

      for await (const part of stream) {
        if (part.choices.length > 0) {
          const choice = part.choices[0];

          if (choice.finish_reason === 'content_filter') {
            content += '\n\n**[Response was cut short by content filter]**';
          }

          if (choice.delta.content) {
            content += choice.delta.content;
            if (Date.now() - lastWriteTime > 5000) {
              await ctx.runMutation(internal.insights.setContent, { insightId, content });
              lastWriteTime = Date.now();
            }
          }
        }

        if (part.usage) {
          await ctx.runMutation(internal.insights.setUsage, {
            insightId,
            userId,
            inputTokens: part.usage.prompt_tokens,
            outputTokens: part.usage.completion_tokens,
            totalTokens: part.usage.total_tokens,
            subscriptionStartTime,
            subscriptionType,
          });
        }
      }

      await ctx.runMutation(internal.insights.setContent, { insightId, content, isLoading: false });
    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        console.error(error);
        await ctx.runMutation(internal.insights.setContent, {
          insightId,
          content: `An unexpected error occurred: ${error.message}.`,
          isLoading: false,
        });
      } else {
        await ctx.runMutation(internal.insights.setContent, {
          insightId,
          content: 'An unexpected error occurred. Please try again later.',
          isLoading: false,
        });
        throw error;
      }
    }
  },
});
```

### Summary of code changes

| Location       | What changes                                                                |
| -------------- | --------------------------------------------------------------------------- |
| Import         | `AzureOpenAI` → `OpenAI, AzureOpenAI` (keep both for type narrowing)        |
| Client init    | Extracted to `createClients()` factory, reads `AI_PROVIDER` env var         |
| Model names    | Removed hard-coded strings; read from `AI_CHAT_MODEL` / `AI_INSIGHTS_MODEL` |
| Error catch    | `AzureOpenAI.APIError` → `OpenAI.APIError` (base class, covers both)        |
| Error messages | Reworded to be provider-neutral                                             |
| Logic          | Streaming loop, token recording, DB mutations — **unchanged**               |

---

## Ollama-Specific Notes

### Enable the OpenAI-compatible API

Ollama's OpenAI-compatible endpoint is enabled by default at port `11434`. No extra configuration needed.

```bash
# Verify it's running
curl http://<ollama-host>:11434/api/tags
```

### Accessing Ollama from a different machine

Ollama binds to `127.0.0.1` by default. To allow access from the Convex backend container running on a different host, set this on the Ollama machine:

```bash
# On the machine running Ollama
OLLAMA_HOST=0.0.0.0 ollama serve
```

Or if running Ollama as a systemd service, add to `/etc/systemd/system/ollama.service`:

```ini
[Service]
Environment="OLLAMA_HOST=0.0.0.0"
```

### Pull the model

```bash
ollama pull gpt-oss:20b
```

### `stream_options: { include_usage: true }`

Ollama has supported this since version 0.3. If you are on an older version, the `part.usage` field will be `null` — token counts simply won't be recorded, but streaming will work fine. The updated code guards for this with `if (part.usage)`.

### `max_completion_tokens`

The `max_completion_tokens` parameter (OpenAI style) is supported by Ollama 0.3+. On older versions it falls back to `max_tokens`. Either way the call will not error.

### Context window

Local models typically have smaller context windows than cloud models. If you see truncated responses on insights (which use up to 8192 output tokens), reduce `max_completion_tokens` in `streamInsights`, or use a model with a larger context window (e.g., `gpt-oss:20b` with a 32k context).

---

## docker-compose.yml — No Changes Required

The Convex backend runs inside Docker and makes outbound HTTP calls to the AI endpoint. As long as `AI_BASE_URL` is reachable from the Docker host network (e.g., `http://192.168.1.50:11434/v1`), no Docker network changes are needed.

If Ollama is running on the **same machine** as Docker:

- On Linux: use `http://172.17.0.1:11434/v1` (Docker bridge gateway) or `http://host-gateway:11434/v1`
- On macOS/Windows: use `http://host.docker.internal:11434/v1`

---

## Migration Checklist

- [ ] Update `convex/use_openai.ts` with the new `createClients()` factory
- [ ] Copy updated `.env.selfhost.example` / `.env.cloud.example`
- [ ] In `.env.local`: set `AI_PROVIDER`, `AI_BASE_URL`, `AI_API_KEY`, `AI_CHAT_MODEL`, `AI_INSIGHTS_MODEL`
- [ ] Sync env vars to Convex: `npm run selfhost -- --sync-only` (self-hosted) or via Convex dashboard (cloud)
- [ ] Pull the target model: `ollama pull gpt-oss:20b`
- [ ] Verify Ollama is accessible from the Convex container/host: `curl http://<AI_BASE_URL>/models`
- [ ] Restart services: `npm run docker:down && npm run docker:up`
- [ ] Test AI chat in the simulator
- [ ] Test insights generation

---

## Other Compatible Providers

The same `openai-compatible` path works for:

| Provider        | `AI_BASE_URL`                  | `AI_API_KEY`             |
| --------------- | ------------------------------ | ------------------------ |
| Ollama (local)  | `http://<host>:11434/v1`       | `ollama` (any string)    |
| LM Studio       | `http://localhost:1234/v1`     | `lm-studio` (any string) |
| OpenRouter      | `https://openrouter.ai/api/v1` | your OpenRouter key      |
| Standard OpenAI | `https://api.openai.com/v1`    | your OpenAI key          |
| vLLM            | `http://<host>:8000/v1`        | `dummy`                  |
