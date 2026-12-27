// Single-key commands are deliberately limited to non-editing contexts.
export function shortcutAction(event, { helpOpen, overlayOpen, hasCandidate, hasSearch }) {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }
  if (event.key === "Escape" && helpOpen) {
    return "closeHelp";
  }
  if (event.key === "Escape" && overlayOpen) {
    return "closeOverlay";
  }
  if (helpOpen || overlayOpen || event.repeat) {
    return null;
  }
  const target = event.target;
  if (target?.isContentEditable || target?.closest?.("input, textarea, select, [role='textbox']")) {
    return null;
  }
  switch (event.key) {
    case "/":
      return "focusSearch";
    case "?":
      return "openHelp";
    case "a":
      return hasCandidate ? "toggleCandidate" : null;
    case "Escape":
      return hasSearch ? "clearSearch" : null;
    default:
      return null;
  }
}

export function bindKeyboardShortcuts({
  searchInput,
  helpButton,
  helpDialog,
  closeHelpButton,
  enabled,
  focusSearch,
  getCandidateButton,
  hasOverlay,
  closeOverlay,
}) {
  const openHelp = () => {
    if (!helpDialog.open) {
      helpDialog.showModal();
    }
  };
  const closeHelp = () => helpDialog.close();
  helpButton.addEventListener("click", openHelp);
  closeHelpButton.addEventListener("click", closeHelp);

  window.addEventListener("keydown", (event) => {
    const candidate = getCandidateButton(event.target);
    const action = shortcutAction(event, {
      helpOpen: helpDialog.open,
      overlayOpen: hasOverlay(),
      hasCandidate: Boolean(candidate),
      hasSearch: Boolean(searchInput.value),
    });
    if (!action || (!enabled() && !["openHelp", "closeHelp", "closeOverlay"].includes(action))) {
      return;
    }

    event.preventDefault();
    switch (action) {
      case "openHelp":
        openHelp();
        break;
      case "closeHelp":
        closeHelp();
        break;
      case "closeOverlay":
        closeOverlay();
        break;
      case "focusSearch":
        focusSearch();
        break;
      case "clearSearch":
        searchInput.value = "";
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        break;
      case "toggleCandidate": {
        const cardId = candidate.closest(".photo-card")?.id;
        candidate.click();
        // Candidate changes rerender the grid; keep keyboard focus attached.
        if (cardId) {
          document.getElementById(cardId)?.querySelector(".photo-candidate-button")?.focus({ preventScroll: true });
        }
        break;
      }
    }
  });
}
