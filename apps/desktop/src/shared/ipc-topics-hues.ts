// The topic hue read of the IPC (T233 round 3, finding 1): one source of a topic's hue for every
// lens. The area has its own channel and typed surface, as `topics.history` does.
import { z } from "zod";

/** The channels of the area, `app:topics:*`. */
export const topicsHuesChannels = {
  topicsHues: "app:topics:hues"
} as const;

export const TopicHueSchema = z
  .object({
    topicId: z.string().uuid(),
    /** The rank among the topic's live siblings by creation, modulo six (`--graph-topic-1..6`). */
    hue: z.number().int().min(0).max(5)
  })
  .strict();
export type TopicHue = z.infer<typeof TopicHueSchema>;

/** Every live non-root topic of the active tree; a library without a tree answers []. */
export const TopicsHuesSchema = z.array(TopicHueSchema);
export type TopicsHues = z.infer<typeof TopicsHuesSchema>;

/** The member `window.app.topics.hues` as this area defines it. */
export interface TopicsHuesApi {
  /** Every live topic's hue index, read without AI and without a write. */
  hues: () => Promise<TopicsHues>;
}
