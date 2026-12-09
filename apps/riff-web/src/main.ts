import { byId, mountAudio } from "./audio/panel.ts";
import { starter } from "./audio/preset.ts";
import "./style.css";

const effectInputs = ["gain", "highpass", "drive", "lowpass"].map(byId<HTMLInputElement>);
const bypassInputs = [0, 1, 2, 3].map((index) => byId<HTMLInputElement>(`bypass-${index}`));
let rig = starter();
const audio = mountAudio(() => rig);
function showRig() {
  rig.forEach((stage, index) => {
    effectInputs[index].value = String(stage.value);
    bypassInputs[index].checked = stage.bypass;
    const unit = index === 0 || index === 2 ? "dB" : "Hz";
    byId(`${effectInputs[index].id}-value`).textContent = `${stage.value.toLocaleString()} ${unit}`;
  });
}
effectInputs.forEach((input, index) => {
  input.addEventListener("input", () => {
    rig[index].value = input.valueAsNumber;
    showRig();
    if (index === 0) audio.apply({ gain: rig[index].value });
    if (index === 2) audio.apply({ drive: rig[index].value });
    if (index === 1 || index === 3) {
      const { kind, value } = rig[index];
      audio.apply({ edits: { [index]: { parameters: { kind, values: [value] } } } }, "Filter updated.");
    }
  });
  bypassInputs[index].addEventListener("change", () => {
    rig[index].bypass = bypassInputs[index].checked;
    audio.apply({ bypass: rig.map((stage) => stage.bypass) });
  });
});
byId("reset").addEventListener("click", () => {
  rig = starter();
  showRig();
  audio.apply({ stages: rig }, "Starter preset restored. Enable monitoring again when ready.");
});

showRig();
