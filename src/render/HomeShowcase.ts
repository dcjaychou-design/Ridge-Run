import { START_X, TRAILER_HALF_WIDTH, VEHICLES } from "../constants";
import { VehiclePhysics } from "../physics/VehiclePhysics";
import { getLiveTuning } from "../physics/tuning";
import { getWorldMap, getWorldSeed, getWorldTerrainVersion } from "../physics/terrain";
import type { RenderContext, VehicleConfig, ViewState } from "../types";

/** The menu presents a parked rig on an open ridge, away from the launch
 * barrier. Its pose is separate from the live car and uses the same ground
 * fitting as the solver, so starting a run never changes the real spawn. */
export class HomeShowcase {
  private readonly machine = new VehiclePhysics(VEHICLES.rally);
  private readonly view: ViewState = { x: 0, y: 0, scale: 1 };
  private context: RenderContext | null = null;
  private poseKey = "";

  get car() { return this.machine.car; }

  compose(rc: RenderContext, config: VehicleConfig): RenderContext {
    const key = `${config.id}:${getWorldMap()}:${getLiveTuning().terrainScale}:${getWorldSeed()}:${getWorldTerrainVersion()}`;
    if (key !== this.poseKey) {
      this.machine.setVehicle(config);
      this.machine.parkAt(START_X + 81.5);
      this.poseKey = key;
    }
    // An art-directed close-up has its own lens. Changing the racing camera
    // must never crop a bumper on the title screen, even on a narrow phone.
    const { width: w, height: h } = rc;
    const portrait = w < h * 0.94;
    const size = (config.id === "truck" ? 0.82 : config.id === "moto" ? 1.1 : 1);
    this.view.scale = Math.min(w * (portrait ? 0.164 : 0.092), h * 0.17) * size;
    // A portrait bottom sheet leaves the upper third for the live route preview.
    const framing = portrait ? (rc.mapSheet ? -0.31 : -0.008) : 0.113;
    if (portrait && rc.mapSheet) this.view.scale = Math.min(this.view.scale, h * 0.105 * size);
    this.view.x = this.car.x - (portrait ? 0.058 : 0.209) * w / this.view.scale;
    // Leave room for the actual bed behind the hitch, including on a narrow phone.
    // displayLength belongs to the cab and is also used for its sprite bounds.
    const trailer = this.car.trailer;
    if (trailer) {
      const rear = trailer.x - TRAILER_HALF_WIDTH;
      const front = this.car.x + config.displayLength / 2;
      const span = front - rear;
      this.view.scale = Math.min(this.view.scale, w * (portrait ? 0.78 : 0.42) / span);
      this.view.x = (front + rear) / 2 - (portrait ? 0.01 : 0.21) * w / this.view.scale;
    }
    this.view.y = this.car.y - framing * h / this.view.scale;
    if (!this.context) this.context = { ...rc, view: this.view };
    else {
      Object.assign(this.context, rc);
      this.context.view = this.view;
    }
    this.context.showcase = true;
    return this.context;
  }
}
