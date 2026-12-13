import { useEffect, useRef, useState } from "react";
import { IconCoin } from "@tabler/icons-react";
import { palette } from "./palette";

export function CoinLogo({
  asset,
  onPalette,
}: {
  asset: string;
  onPalette?: (colors: ReturnType<typeof palette>) => void;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const [failed, fail] = useState(false);
  useEffect(() => {
    const image = ref.current;
    if (!image || !onPalette) return;
    let active = true;
    // decode also resolves for images loaded before hydration.
    image
      .decode()
      .then(() => {
        if (!active) return;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 40;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(image, 0, 0, 40, 40);
        onPalette(palette(ctx.getImageData(0, 0, 40, 40).data));
      })
      .catch(() => {
        if (active) onPalette({ primary: 215, secondary: 225, saturation: 5 });
      });
    return () => {
      active = false;
    };
  }, [asset, onPalette]);
  if (failed)
    return (
      <span className="coin-logo missing">
        <IconCoin />
      </span>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- Original small raster is read locally for the ambient palette.
    <img
      ref={ref}
      className="coin-logo"
      width={32}
      height={32}
      alt=""
      loading={onPalette ? "eager" : "lazy"}
      src={"/api/coin?asset=" + encodeURIComponent(asset)}
      onError={() => fail(true)}
    />
  );
}
