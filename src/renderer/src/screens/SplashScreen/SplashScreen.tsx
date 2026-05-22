/**
 * SplashScreen — 应用启动画面（品牌动画）。
 * 挂载后立即回调 onFinished，实际停留时间由 App.tsx 中的 SPLASH_MIN_MS 控制。
 */

import { useEffect } from "react";
import splashBg from "../../assets/hermesbg.webp";
import splashLogo from "../../assets/splashtext-w.webp";

interface SplashScreenProps {
  onFinished: () => void;
}

function SplashScreen({ onFinished }: SplashScreenProps): React.JSX.Element {
  useEffect(() => {
    onFinished();
  }, [onFinished]);

  return (
    <div className="splash-screen">
      <img className="splash-bg" src={splashBg} alt="" />
      <img className="splash-logo" src={splashLogo} alt="Hermes Agent" />
    </div>
  );
}

export default SplashScreen;
