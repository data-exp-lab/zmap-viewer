/**
 * vtk.js glue for navigation: reading and writing a vtk.js camera, the ray through a pixel, and
 * the depth of what is drawn under one (for orbiting about and zooming toward it). An application
 * builds a {@link NavigationHost} from these; the rest of the package does not know vtk.js.
 */
import { FieldAssociations } from '@kitware/vtk.js/Common/DataModel/DataSet/Constants';
import type { vtkCamera } from '@kitware/vtk.js/Rendering/Core/Camera';
import type { vtkRenderer } from '@kitware/vtk.js/Rendering/Core/Renderer';
import vtkOpenGLHardwareSelector from '@kitware/vtk.js/Rendering/OpenGL/HardwareSelector';
import type vtkOpenGLRenderWindow from '@kitware/vtk.js/Rendering/OpenGL/RenderWindow';
import type { Vec3 } from '@data-exp-lab/core';
import type { CameraState } from '../camera.ts';
import type { Ray } from '../moves.ts';

export function readCamera(camera: vtkCamera): CameraState {
  return {
    position: camera.getPosition() as Vec3,
    focalPoint: camera.getFocalPoint() as Vec3,
    viewUp: camera.getViewUp() as Vec3,
    viewAngle: camera.getViewAngle(),
    parallel: camera.getParallelProjection(),
    parallelScale: camera.getParallelScale(),
  };
}

/** Sets the camera; the caller resets clipping and renders. */
export function writeCamera(camera: vtkCamera, c: CameraState): void {
  camera.setPosition(...c.position);
  camera.setFocalPoint(...c.focalPoint);
  camera.setViewUp(...c.viewUp);
  camera.setViewAngle(c.viewAngle);
  camera.setParallelProjection(c.parallel);
  camera.setParallelScale(c.parallelScale);
}

/**
 * A renderer in an element on the page. Pixels are CSS pixels from the element's top-left, as
 * pointer events give them.
 */
export class VtkViewport {
  private readonly renderer: vtkRenderer;
  private readonly view: vtkOpenGLRenderWindow;
  private readonly element: HTMLElement;
  private selector: vtkOpenGLHardwareSelector | null = null;

  constructor(renderer: vtkRenderer, view: vtkOpenGLRenderWindow, element: HTMLElement) {
    this.renderer = renderer;
    this.view = view;
    this.element = element;
  }

  /** Display coordinates (device pixels from the bottom-left) of a pixel, or null while the element has no size. */
  displayPoint(px: number, py: number): [number, number] | null {
    const [width, height] = this.view.getSize();
    const rect = this.element.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return [(px / rect.width) * width, (1 - py / rect.height) * height];
  }

  /** The ray through a pixel, in world (drawn) coordinates. */
  ray(px: number, py: number): Ray {
    const [x, y] = this.displayPoint(px, py) ?? [0, 0];
    const near = this.view.displayToWorld(x, y, 0, this.renderer) as Vec3;
    const far = this.view.displayToWorld(x, y, 1, this.renderer) as Vec3;
    return { origin: near, direction: [far[0] - near[0], far[1] - near[1], far[2] - near[2]] };
  }

  /** Where the nearest drawn thing under a pixel is, in world coordinates; null over the background. */
  async pick(px: number, py: number): Promise<Vec3 | null> {
    const d = this.displayPoint(px, py);
    if (!d) return null;
    const [x, y] = [Math.round(d[0]), Math.round(d[1])];
    if (!this.selector) {
      this.selector = vtkOpenGLHardwareSelector.newInstance({ captureZValues: true });
      this.selector.attach(this.view, this.renderer);
      // Only the depth is used. With cells, vtk.js rebuilds every mapper's buffers going into and
      // out of each selection (it flattens them for cell ids), which on a large point cloud made
      // each zoom and each end of a move upload hundreds of megabytes. Points need no rebuild, and
      // the hit and its depth still come from the actor pass, as drawn.
      this.selector.setFieldAssociation(FieldAssociations.FIELD_ASSOCIATION_POINTS);
    }
    const [node] = await this.selector.selectAsync(this.renderer, x, y, x, y);
    const p = node?.getProperties().worldPosition as number[] | undefined;
    if (!p || p.length < 3 || !p.every(Number.isFinite)) return null;
    return [p[0], p[1], p[2]];
  }

  dispose(): void {
    this.selector?.delete();
    this.selector = null;
  }
}
