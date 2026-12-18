import type { ReactNode } from "react";

export type ChessPieceProps = {
  type: "p" | "n" | "b" | "r" | "q" | "k";
  color: "w" | "b";
  className?: string;
};

/** Original, font-independent silhouettes drawn on one shared 64px grid. */
export default function ChessPiece({
  type,
  color,
  className,
}: ChessPieceProps) {
  const white = color === "w";
  const fill = white ? "#faf8f0" : "#25312c";
  const outline = white ? "#34463c" : "#60746a";
  const detail = white ? "#34463c" : "#a4b7aa";

  let silhouette: ReactNode;

  switch (type) {
    case "p":
      silhouette = (
        <>
          <circle cx="32" cy="19" r="7.5" />
          <path d="M27.5 27.5h9c-1.6 6.1-.3 11 4.5 16.5H23c4.8-5.5 6.1-10.4 4.5-16.5Z" />
          <path d="M26.5 28h11" fill="none" />
        </>
      );
      break;
    case "r":
      silhouette = (
        <>
          <path d="M19 12h7v7h4v-7h4v7h4v-7h7v12l-5 5H24l-5-5Z" />
          <path d="M25 29h14l2 15H23Z" />
          <path d="M24 25h16M26 39h12" fill="none" stroke={detail} />
        </>
      );
      break;
    case "n":
      silhouette = (
        <>
          <path d="M21 44c.4-8.3 7.8-12.1 12.5-16.3l-9.2 2.8-7.8-5.7 8.8-12.2 1-5.1 7 4.7c11.1 1.7 15.9 11.6 14.3 23.2L45 44Z" />
          <path d="m25.3 12.6 7 4.1M37 24c3.4 4.9 2.3 11.7-.5 16" fill="none" stroke={detail} />
          <circle cx="28.6" cy="20.5" r="1.7" fill={detail} stroke="none" />
          <path d="m20.6 25.8 3.3-1" fill="none" stroke={detail} />
        </>
      );
      break;
    case "b":
      silhouette = (
        <>
          <path d="M32 9c-3.1 4.2-9.5 10.1-9.5 16 0 5.3 4.1 9.5 9.5 9.5s9.5-4.2 9.5-9.5C41.5 19.1 35.1 13.2 32 9Z" />
          <path d="m35.5 16.5-7 7" fill="none" stroke={detail} />
          <path d="M28 34.5h8l5 9.5H23Z" />
          <path d="M26 39h12" fill="none" stroke={detail} />
        </>
      );
      break;
    case "q":
      silhouette = (
        <>
          <path d="m18 19 6.5 10.5L32 16l7.5 13.5L46 19l-4.5 18h-19Z" />
          <circle cx="16.5" cy="15.5" r="3.5" />
          <circle cx="32" cy="11.5" r="3.5" />
          <circle cx="47.5" cy="15.5" r="3.5" />
          <path d="M24 37h16l1.5 7h-19Z" />
          <path d="M25 33h14" fill="none" stroke={detail} />
        </>
      );
      break;
    case "k":
      silhouette = (
        <>
          <path d="M29.5 8h5v5h5v5h-5v5h-5v-5h-5v-5h5Z" />
          <path d="M32 25c-4.5-7.6-14.6-4.6-12 3.6l5.5 9.4h13l5.5-9.4C46.6 20.4 36.5 17.4 32 25Z" />
          <path d="M25.5 38h13l3 6h-19Z" />
          <path d="M25 33h14" fill="none" stroke={detail} />
        </>
      );
      break;
  }

  return (
    <svg
      viewBox="0 0 64 64"
      width="64"
      height="64"
      className={className}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <g
        fill={fill}
        stroke={outline}
        strokeWidth="2.2"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {silhouette}
        <path d="M23 44h18l3.5 5H19.5Z" />
        <path d="M20 49h24l3 6H17Z" />
        <path d="M22 51.5h20" fill="none" stroke={detail} strokeWidth="1.4" opacity=".55" />
      </g>
    </svg>
  );
}
