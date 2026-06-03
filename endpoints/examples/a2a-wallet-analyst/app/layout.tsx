export const metadata = { title: "A2A Wallet Analyst" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "monospace", background: "#0a0a0a", color: "#e0e0e0", padding: "2rem" }}>
        {children}
      </body>
    </html>
  );
}
