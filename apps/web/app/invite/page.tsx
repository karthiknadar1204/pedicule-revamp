import { account } from "../dashboard/api";
import { AcceptInvitation } from "./accept";

export const metadata = {
  title: "Workspace invitation | Pedicule",
  robots: { index: false },
};

export default async function Invite() {
  const user = await account();
  return <AcceptInvitation email={user?.email} />;
}
