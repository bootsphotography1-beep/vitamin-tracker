// The setup page's Copy button. Without JavaScript the button stays hidden and the link can still be selected.
const button = document.querySelector("[data-copy]");
if (button && navigator.clipboard) {
  const label = button.querySelector("span");
  const idle = label.textContent;
  let timer = 0;
  button.hidden = false;
  button.addEventListener("click", async () => {
    let said = "Copied";
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.dataset.done = "";
    } catch {
      said = "Select the link to copy it";
    }
    label.textContent = said;
    clearTimeout(timer);
    timer = setTimeout(() => {
      label.textContent = idle;
      delete button.dataset.done;
    }, 2000);
  });
}
