document.querySelector("form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = document.querySelector("#message");
  try {
    const response = await fetch("/admin/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: new FormData(form).get("password") })
    });
    if (response.ok) location.replace("/admin");
    else message.textContent = response.status === 401 ? "비밀번호를 확인해 주세요." : "로그인 설정을 확인해 주세요.";
  } catch {
    message.textContent = "연결을 확인하고 다시 시도해 주세요.";
  }
});
