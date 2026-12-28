function TokenGenerator() {
  const { createElement: h, useRef, useState } = window.__SHARKORD_REACT__;
  const [token, setToken] = useState("");
  const [status, setStatus] = useState("");
  const input = useRef(null);

  function generate() {
    if (
      token &&
      !window.confirm(
        "Replace the generated token? Copy it first if you still need it. Your saved webhook token will not change.",
      )
    )
      return;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    setToken(
      Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""),
    );
    setStatus("");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(token);
      if (input.current?.value === token) setStatus("Copied.");
    } catch {
      if (input.current?.value !== token) return;
      input.current.focus();
      input.current.select();
      setStatus("Clipboard unavailable. Copy the selected token manually.");
    }
  }

  const button = "rounded-md px-4 py-2 text-sm font-medium cursor-pointer";
  return h(
    "section",
    { className: "space-y-4" },
    h("h3", { className: "text-lg font-semibold" }, "Token Generator"),
    h(
      "p",
      { className: "text-sm text-muted-foreground" },
      "Copy the token before leaving this tab. Store it securely, then paste it into Webhook token in Settings. Saving replaces your current token and stops requests that use it.",
    ),
    h(
      "button",
      {
        type: "button",
        className: button + " bg-primary text-primary-foreground",
        onClick: generate,
      },
      "Generate Token",
    ),
    token &&
      h(
        "div",
        { className: "flex items-center gap-2" },
        h("input", {
          ref: input,
          readOnly: true,
          value: token,
          "aria-label": "Generated token",
          className:
            "min-w-0 flex-1 rounded-md border bg-background px-3 py-2 font-mono text-sm",
          onClick: (event) => event.currentTarget.select(),
        }),
        h(
          "button",
          { type: "button", className: button + " border", onClick: copy },
          "Copy",
        ),
      ),
    h("p", { role: "status", className: "text-sm" }, status),
  );
}

export const components = {};
export const tabs = [
  {
    id: "token-generator",
    label: "Token Generator",
    component: TokenGenerator,
  },
];
