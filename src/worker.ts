interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  TOKEN_ENCRYPTION_KEY: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Keep the frontend static for now; runtime secrets remain server-side
    // and are not exposed to browser JavaScript.
    return env.ASSETS.fetch(request);
  },
};
