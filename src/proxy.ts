import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Member pages redirect to sign-in when there is no session. This is a UX
// convenience only: the real access checks run in every Convex function.
const isMemberRoute = createRouteMatcher(["/board(.*)", "/listings(.*)", "/requests(.*)", "/incoming(.*)", "/admin(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (isMemberRoute(req)) await auth.protect();
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
