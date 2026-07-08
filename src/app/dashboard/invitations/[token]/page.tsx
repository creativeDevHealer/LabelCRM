import { redirect } from "next/navigation";

/** Legacy dashboard invitation URLs → public invite landing. */
export default async function LegacyInvitationRedirect({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  redirect(`/invite/${token}`);
}
