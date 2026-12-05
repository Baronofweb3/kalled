import { CORS, options } from "@/lib/actions";
export const OPTIONS = options;
// Maps website URLs to action endpoints so a link to a call page can unfurl as a Blink.
export async function GET() {
  return new Response(JSON.stringify({
    rules: [
      { pathPattern: "/c/*", apiPath: "/api/actions/bet/*" },
      { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
    ],
  }), { headers: CORS });
}
