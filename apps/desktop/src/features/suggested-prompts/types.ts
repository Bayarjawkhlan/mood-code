export type PromptOffer = {
  prompts: ReadonlyArray<string>
  // The agent is still guessing; its prompt goes first when it comes.
  isThinking: boolean
}

export type OfferedPrompts = PromptOffer & { stop: () => void }

export type OfferPrompts = (onChange: (offer: PromptOffer) => void) => OfferedPrompts | null
