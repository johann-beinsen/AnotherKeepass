// Runs inside the page (chrome.scripting.executeScript serialises this one function, so it
// must not use anything from outside its body). Fills the visible password field and the text
// field before it, firing the events frameworks like React listen to.
export function fillFields(username: string, password: string, submit = false): boolean {
  // clearly visible only: not hidden by an ancestor (opacity 0, visibility) either
  const visible = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width >= 8 && r.height >= 8 && s.visibility !== 'hidden' && s.display !== 'none'
      && el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true });
  };
  const set = (el: HTMLInputElement, value: string) => {
    // the native setter, so controlled inputs see the change
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    el.focus();
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input')).filter(i => !i.disabled && !i.readOnly && visible(i));
  const pass = inputs.find(i => i.type === 'password');
  const textTypes = ['text', 'email', 'tel', ''];
  let user: HTMLInputElement | undefined;
  if (pass) {
    // the nearest text field before the password field
    const before = inputs.slice(0, inputs.indexOf(pass)).filter(i => textTypes.includes(i.type));
    user = before[before.length - 1];
  } else {
    // first step of a two-step login: only a user name field on the page
    user = inputs.find(i => textTypes.includes(i.type) && /user|login|mail|name|account/i.test(i.name + i.id + i.autocomplete));
  }
  if (user && username) set(user, username);
  if (pass) set(pass, password);
  // send it (the option in the app): the form's own button, so the page's handlers run
  if (submit && pass?.form) {
    const form = pass.form;
    const button = form.querySelector<HTMLElement>('button[type=submit], input[type=submit], button:not([type])');
    setTimeout(() => { if (button && visible(button)) button.click(); else form.requestSubmit(); }, 100);
  }
  return !!(user || pass);
}
