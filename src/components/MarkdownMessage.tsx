import { useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { QiCharCheck, QiCopy } from "qingicon-react";
import { isEnglishLocale, useI18n } from "../lib/i18n";

interface MarkdownMessageProps {
  content: string;
  isError?: boolean;
}

function isSafeHref(href?: string): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("#") || trimmed.startsWith("/")) return true;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

function CodeBlock({
  language,
  code,
}: {
  language?: string;
  code: string;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failure in restricted iframes
    }
  };

  return (
    <div className="my-2.5 border border-[#E5E7EB] rounded-lg overflow-hidden bg-[#F8F9FB]">
      <div className="px-3 py-1.5 bg-[#F1F3F6] border-b border-[#E5E7EB] flex items-center justify-between gap-2">
        <span className="text-[11px] font-mono text-[#6B7280] truncate">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="flex items-center gap-1 text-[11px] font-medium text-[#4B5563] hover:text-[#0F766E] transition-colors whitespace-nowrap shrink-0"
          aria-label={t("复制代码", "Copy code")}
        >
          {copied ? (
            <>
              <QiCharCheck size={12} optical className="text-[#0F766E] shrink-0" />
              <span>{t("已复制", "Copied")}</span>
            </>
          ) : (
            <>
              <QiCopy size={12} optical className="shrink-0" />
              <span>{t("复制", "Copy")}</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[11.5px] leading-relaxed font-mono text-[#1F2937] m-0">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join("");
  if (node && typeof node === "object" && "props" in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return extractNodeText(props?.children);
  }
  return "";
}

const markdownComponents: Components = {
  h1: ({ children }) => (
    <h1 className="text-[15px] font-semibold text-[#111827] mt-3.5 mb-1.5 first:mt-0 leading-snug">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-[14px] font-semibold text-[#111827] mt-3 mb-1.5 first:mt-0 leading-snug pb-1 border-b border-[#EEF0F3]">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-[13.5px] font-semibold text-[#111827] mt-2.5 mb-1 first:mt-0 leading-snug">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="text-[13px] font-semibold text-[#1F2937] mt-2 mb-1 first:mt-0 leading-snug">
      {children}
    </h4>
  ),
  h5: ({ children }) => (
    <h5 className="text-[12.5px] font-semibold text-[#374151] mt-2 mb-1 first:mt-0 leading-snug">
      {children}
    </h5>
  ),
  h6: ({ children }) => (
    <h6 className="text-[12px] font-semibold text-[#4B5563] mt-2 mb-1 first:mt-0 leading-snug">
      {children}
    </h6>
  ),
  p: ({ children }) => (
    <p className="leading-relaxed my-1.5 first:mt-0 last:mb-0 break-words">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="my-1.5 first:mt-0 last:mb-0 pl-5 list-disc space-y-1 marker:text-[#9CA3AF]">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-1.5 first:mt-0 last:mb-0 pl-5 list-decimal space-y-1 marker:text-[#6B7280] marker:tabular-nums">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed break-words">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 first:mt-0 last:mb-0 pl-3 py-0.5 border-l-2 border-[#0F766E]/45 text-[#4B5563] bg-[#F8FAFC] rounded-r-md pr-2">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3 border-t border-[#E5E7EB]" />,
  strong: ({ children }) => (
    <strong className="font-semibold text-[#111827]">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => <del className="line-through text-[#6B7280]">{children}</del>,
  a: ({ href, children }) => {
    if (!isSafeHref(href)) {
      return <span>{children}</span>;
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[#0F766E] underline decoration-[#0F766E]/40 underline-offset-2 hover:decoration-[#0F766E] break-all"
      >
        {children}
      </a>
    );
  },
  img: ({ alt, src }) => {
    if (src && isSafeHref(src)) {
      return (
        <a
          href={src}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#0F766E] underline decoration-[#0F766E]/40 underline-offset-2 text-xs"
        >
          {alt || (isEnglishLocale() ? "View image" : "查看图片")}
        </a>
      );
    }
    return (
      <span className="text-[#6B7280] text-xs">
        {alt || (isEnglishLocale() ? "Image" : "图片")}
      </span>
    );
  },
  table: ({ children }) => (
    <div className="my-2.5 overflow-x-auto border border-[#E5E7EB] rounded-lg">
      <table className="w-full border-collapse text-[12px] text-left">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-[#F3F4F6] text-[#374151]">{children}</thead>,
  tbody: ({ children }) => <tbody className="divide-y divide-[#EEF0F3] bg-white">{children}</tbody>,
  tr: ({ children }) => <tr className="divide-x divide-[#EEF0F3]">{children}</tr>,
  th: ({ children }) => (
    <th className="px-2.5 py-1.5 font-semibold text-[#111827] whitespace-nowrap">{children}</th>
  ),
  td: ({ children }) => (
    <td className="px-2.5 py-1.5 text-[#374151] align-top break-words">{children}</td>
  ),
  input: ({ type, checked }) => {
    if (type === "checkbox") {
      return (
        <input
          type="checkbox"
          checked={Boolean(checked)}
          readOnly
          tabIndex={-1}
          className="mr-1.5 align-middle accent-[#0F766E] rounded border-[#CBD2D9]"
        />
      );
    }
    return null;
  },
  pre: ({ children }) => {
    const child = Array.isArray(children) ? children[0] : children;
    if (child && typeof child === "object" && "props" in child) {
      const codeProps = (child as { props?: { className?: string; children?: ReactNode } }).props;
      const langMatch = (codeProps?.className || "").match(/language-([a-zA-Z0-9_+-]+)/);
      const rawCode = extractNodeText(codeProps?.children).replace(/\n$/, "");
      return <CodeBlock language={langMatch?.[1]} code={rawCode} />;
    }
    const rawCode = extractNodeText(children).replace(/\n$/, "");
    return <CodeBlock code={rawCode} />;
  },
  code: ({ className, children }) => {
    const isBlock = Boolean(className && /language-/.test(className));
    if (isBlock) {
      return <code className={className}>{children}</code>;
    }
    return (
      <code className="px-1.5 py-0.5 bg-[#F1F5F9] border border-[#E2E8F0]/70 rounded font-mono text-[11.5px] text-[#0F172A] break-words">
        {children}
      </code>
    );
  },
};

export function MarkdownMessage({ content, isError = false }: MarkdownMessageProps) {
  if (isError) {
    return <div className="whitespace-pre-wrap break-words leading-relaxed">{content}</div>;
  }

  return (
    <div className="w-full min-w-0 text-[13px] text-[#1F2937]">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
