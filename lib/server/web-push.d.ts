/** The one function of web-push that lib/server/push.ts uses. The package brings no types of its own. */
declare module "web-push" {
  export function generateRequestDetails(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: { vapidDetails: { subject: string; publicKey: string; privateKey: string }; TTL: number; urgency: "very-low" | "low" | "normal" | "high" },
  ): { endpoint: string; headers: Record<string, string | number>; body: Buffer };
}
