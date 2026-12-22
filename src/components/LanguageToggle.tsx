import { useI18n } from "../lib/i18n";

interface LanguageToggleProps {
  className?: string;
}

/**
 * Matches the compact outlined white-and-teal 文/A EN toggle button.
 */
export function LanguageToggle({ className = "" }: LanguageToggleProps) {
  const { isEn, toggleLocale } = useI18n();

  return (
    <button
      type="button"
      onClick={toggleLocale}
      title={isEn ? "切换为简体中文界面" : "Switch interface to English"}
      aria-label={isEn ? "切换为简体中文" : "Switch to English"}
      className={`inline-flex h-7 items-center gap-1 rounded-[7px] border border-[#0F766E]/45 bg-white px-2 text-[11px] font-medium leading-none text-[#0F766E] transition-colors hover:border-[#0F766E] hover:bg-[#F0FDFA] cursor-pointer shrink-0 select-none ${className}`}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-[13px] w-[13px] shrink-0"
        aria-hidden="true"
      >
        {/* Top-left 文 glyph */}
        <path
          d="M7 3v2M3.2 5.4h7.6M9.4 5.4c-.6 2.8-2.6 5.1-5.8 6.4M5 7.4c1 1.8 2.8 3.3 5.2 4.3"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Top-right curved arrow */}
        <path
          d="M14.5 4.2a6.4 6.4 0 0 1 4.8 4.6"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        {/* Bottom-left curved arrow */}
        <path
          d="M9.5 19.8a6.4 6.4 0 0 1-4.8-4.6"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        {/* Bottom-right A glyph */}
        <path
          d="M12.6 20.5l3.6-8.4 3.6 8.4M13.9 17.7h4.6"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="tracking-wide">{isEn ? "中文" : "EN"}</span>
    </button>
  );
}
