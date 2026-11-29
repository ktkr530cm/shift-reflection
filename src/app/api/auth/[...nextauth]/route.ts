import NextAuth, { NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import { getDb } from "@/lib/db";

const hasGoogleOAuth =
  Boolean(process.env.GOOGLE_CLIENT_ID) && Boolean(process.env.GOOGLE_CLIENT_SECRET);

const authOptions: NextAuthOptions = {
  providers: [
    ...(hasGoogleOAuth
      ? [
          GoogleProvider({
            clientId: process.env.GOOGLE_CLIENT_ID!,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
          }),
        ]
      : []),
    CredentialsProvider({
      id: "family-mock-google",
      name: "Googleアカウント (ローカル家族デモ)",
      credentials: {
        memberId: { label: "家族メンバーID", type: "text" },
        email: { label: "Googleメールアドレス", type: "email" },
        name: { label: "表示名", type: "text" },
      },
      async authorize(credentials) {
        const db = getDb();
        if (credentials?.memberId) {
          const found = db.members.find((m) => m.id === credentials.memberId);
          if (found) {
            return {
              id: found.id,
              name: found.name,
              email: found.email,
            };
          }
        }
        if (credentials?.email) {
          return {
            id: `user-${Date.now()}`,
            name: credentials.name || credentials.email.split("@")[0],
            email: credentials.email,
          };
        }
        return null;
      },
    }),
  ],
  secret: process.env.NEXTAUTH_SECRET || "shift-reflection-family-local-secret-key-2026",
  session: {
    strategy: "jwt",
  },
  callbacks: {
    async session({ session, token }) {
      if (session.user && token.sub) {
        (session.user as any).id = token.sub;
      }
      return session;
    },
  },
};

const handler = NextAuth(authOptions);
export { handler as GET, handler as POST };
