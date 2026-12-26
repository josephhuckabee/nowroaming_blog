import { supabase } from "./supabase-client.js";

const form = document.querySelector(".signup");
const button = form.querySelector("button");
const message = form.querySelector('[role="status"]');
if (supabase) button.disabled = false;
else message.textContent = "Signups are temporarily unavailable.";

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  message.textContent = "Joining…";
  try {
    const { error } = await supabase.rpc("subscribe", { email_address: form.email.value.trim() });
    if (error) throw error;
    form.reset();
    message.textContent = "You’re on the list. Thanks for subscribing!";
  } catch {
    message.textContent = "We couldn’t save your address. Check the email and try again.";
  } finally {
    button.disabled = false;
  }
});
