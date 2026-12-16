const player = document.querySelector("video");
const download = document.querySelector(".download");
const versions = document.querySelectorAll("[data-version]");
const media = {
  original: ["/motion/busan-opera.mp4", "/motion/poster.jpg", "/motion/download"],
  revised: ["/motion/busan-opera-revised.mp4", "/motion/poster-revised.jpg", "/motion/download-revised"]
};

for (const button of versions) {
  button.addEventListener("click", () => {
    const [src, poster, href] = media[button.dataset.version];
    player.pause();
    player.src = src;
    player.poster = poster;
    download.href = href;
    versions.forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    player.load();
  });
}

const requested = new URLSearchParams(location.search).get("version");
if (requested === "revised") document.querySelector('[data-version="revised"]').click();
