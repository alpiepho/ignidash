'use node';

import { ConvexError } from 'convex/values';
import { OpenAI, AzureOpenAI } from 'openai';
import { internalAction } from './_generated/server';
import type { Id, Doc } from './_generated/dataModel';
import { internal } from './_generated/api';

import type { SubscriptionType } from './utils/ai_utils';

// ── Provider factory ─────────────────────────────────────────────────────────
//
// Returns an OpenAI-compatible client and the resolved model names.
// Azure uses AzureOpenAI (subclass of OpenAI).
// Every other provider (Ollama, LM Studio, OpenRouter, etc.) uses the base
// OpenAI class with a custom baseURL — they all speak the OpenAI REST API.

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

  // openai-compatible: Ollama, LM Studio, OpenRouter, standard OpenAI, vLLM, etc.
  const baseURL = process.env.AI_BASE_URL;
  const apiKey = process.env.AI_API_KEY ?? 'dummy'; // Ollama ignores this; OpenAI requires it
  if (!baseURL) return { chatClient: null, insightsClient: null, chatModel, insightsModel };

  const client = new OpenAI({ baseURL, apiKey });
  return { chatClient: client, insightsClient: client, chatModel, insightsModel };
}

const { chatClient, insightsClient, chatModel, insightsModel } = createClients();

// ── streamChat ────────────────────────────────────────────────────────────────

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

          // content_filter is Azure-specific; other providers will never send this
          if (choice.finish_reason === 'content_filter') {
            body += '\n\n**[Response was cut short by content filter]**';
          }

          if (choice.delta.content) {
            body += choice.delta.content;
            const now = Date.now();
            if (now - lastWriteTime > 1000) {
              await ctx.runMutation(internal.messages.setBody, { messageId: assistantMessageId, body });
              lastWriteTime = now;
            }
          }
        }

        // part.usage may be null for providers that don't support stream_options.include_usage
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
        const body = `An unexpected error occurred: ${error.message}.`;
        await ctx.runMutation(internal.messages.setBody, { messageId: assistantMessageId, body, isLoading: false });
      } else {
        const body = 'An unexpected error occurred. Please try again later.';
        await ctx.runMutation(internal.messages.setBody, { messageId: assistantMessageId, body, isLoading: false });
        throw error;
      }
    }
  },
});

// ── streamInsights ────────────────────────────────────────────────────────────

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

          // content_filter is Azure-specific; other providers will never send this
          if (choice.finish_reason === 'content_filter') {
            content += '\n\n**[Response was cut short by content filter]**';
          }

          if (choice.delta.content) {
            content += choice.delta.content;
            const now = Date.now();
            if (now - lastWriteTime > 5000) {
              await ctx.runMutation(internal.insights.setContent, { insightId, content });
              lastWriteTime = now;
            }
          }
        }

        // part.usage may be null for providers that don't support stream_options.include_usage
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
        const content = `An unexpected error occurred: ${error.message}.`;
        await ctx.runMutation(internal.insights.setContent, { insightId, content, isLoading: false });
      } else {
        const content = 'An unexpected error occurred. Please try again later.';
        await ctx.runMutation(internal.insights.setContent, { insightId, content, isLoading: false });
        throw error;
      }
    }
  },
});
