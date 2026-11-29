import type { Metadata } from "next";
import "./globals.css";
import "./account-security.css";
import "./compare.css";
import "./flows.css";
import "./home.css";
import "./records.css";
import "./stats.css";
import "./live.css";
import "./guide.css";
import "./pose-workspace.css";
import "./training.css";
import "./mobile-workspace.css";
import "./ux-refinement.css";
import "./workspace-layout.css";
import "./plate.css";
import "./ux-review.css";
import "./design-system.css";
import "./landing.css";
import { UpdateNotice } from "../components/ui/UpdateNotice";

export const metadata: Metadata = {
  title: "MotionLab — 내 PC에서 시작하는 운동 분석",
  description: "MotionLab 오프라인 운동 분석 도구. 반복 분석·동작 비교·운동 기록을 예시로 체험하고 Windows용 앱을 내려받으세요.",
};

// Runs during HTML parsing, before first paint: saved choice ('motionlab-theme', see src/lib/theme.ts) or the OS preference.
const THEME_SCRIPT = `(function(){var d=document.documentElement,t;try{t=localStorage.getItem("motionlab-theme")}catch(e){}if(t!=="light"&&t!=="dark"){try{t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}catch(e){t="light"}}d.setAttribute("data-theme",t)})()`;

export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) {
  return <html lang="ko" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{__html: THEME_SCRIPT}}/></head><body>{children}<UpdateNotice/></body></html>;
}
