interface ImportMetaEnv {
  /** "1" builds in shared viewpoints (see `src/sharing.ts`). */
  readonly VITE_SHARING?: string;
  /** "1" builds in the assistant (see `src/assistant/`). Off unless set; never set for GitHub Pages. */
  readonly VITE_ASSISTANT?: string;
  /** The deployment's OpenAI-compatible gateway, which holds the model credentials; `/llm/v1` if not set. */
  readonly VITE_ASSISTANT_URL?: string;
  /** The model the gateway is asked for; if not set, the person picks one from the gateway's list. */
  readonly VITE_ASSISTANT_MODEL?: string;
  /** "key": each person gives their own API key for the endpoint (Lumen, say). Otherwise the gateway signs them in. */
  readonly VITE_ASSISTANT_AUTH?: string;
}
