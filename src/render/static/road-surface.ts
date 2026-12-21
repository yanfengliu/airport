// Keep distant pavement legible when its surveyed width projects to less than a pixel.
import * as THREE from 'three';
import type { MeshBuilder } from '../builder.ts';
import { ORDER, decalMesh, solidMesh } from './common.ts';

export function roadAttributes(geometry: THREE.BufferGeometry) {
  const positions = geometry.getAttribute('position');
  const offsets = new Float32Array(positions.count * 2);
  // ribbon() emits the left and right edge of each cross-section as a pair.
  for (let i = 0; i < positions.count; i += 2) {
    const x = (positions.getX(i) - positions.getX(i + 1)) / 2;
    const z = (positions.getZ(i) - positions.getZ(i + 1)) / 2;
    offsets.set([x, z, -x, -z], i * 2);
  }
  // The lighting normals in a paved ribbon point up. Keep the actual surface plane
  // separately so the widened edges still meet the ground and follow sloped ramps.
  const surface = new THREE.BufferGeometry();
  surface.setAttribute('position', positions);
  surface.setIndex(geometry.index);
  surface.computeVertexNormals();
  return { offsets, normals: surface.getAttribute('normal').array };
}

export function roadSurface(builder: MeshBuilder, material: THREE.Material, name: string, raised = false, saved?: ReturnType<typeof roadAttributes>): THREE.Mesh {
  const mesh = raised ? solidMesh(builder, material, name, false) : decalMesh(builder, ORDER.road, material, name);
  const { offsets, normals } = saved ?? roadAttributes(mesh.geometry);
  mesh.geometry.setAttribute('roadOffset', new THREE.BufferAttribute(offsets, 2));
  mesh.geometry.setAttribute('roadPlane', new THREE.BufferAttribute(normals, 3));

  const viewport = new THREE.Vector2();
  material.onBeforeRender = renderer => { renderer.getSize(viewport); };
  material.onBeforeCompile = shader => {
    shader.uniforms.roadViewport = { value: viewport };
    shader.vertexShader = 'attribute vec2 roadOffset;\nattribute vec3 roadPlane;\nuniform vec2 roadViewport;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      if (gl_Position.w > 0.0) {
        vec4 across = projectionMatrix * modelViewMatrix * vec4(roadOffset.x, 0.0, roadOffset.y, 0.0);
        vec3 roadTangent = cross(roadPlane, vec3(roadOffset.x, 0.0, roadOffset.y));
        vec4 along = projectionMatrix * modelViewMatrix * vec4(roadTangent, 0.0);
        vec4 centre = gl_Position - across;
        if (centre.w > 0.0) {
          vec2 ndc = centre.xy / centre.w;
          vec2 tangent = (along.xy - ndc * along.w) * roadViewport;
          float len = length(tangent);
          if (len > 0.00001) {
            vec2 normal = vec2(-tangent.y, tangent.x) / len;
            vec2 edge = (gl_Position.xy / gl_Position.w - ndc) * 0.5 * roadViewport;
            float halfWidth = dot(edge, normal);
            vec2 extra = normal * sign(halfWidth) * max(0.75 - abs(halfWidth), 0.0);
            vec2 shift = extra * (2.0 / roadViewport);
            // Perspective depth on a plane is linear in screen space. Move the widened
            // edge onto that plane as well, including when looking almost along the road.
            vec3 plane = normalMatrix * roadPlane;
            float planeDistance = dot(plane, mvPosition.xyz);
            if (abs(planeDistance) > 0.0001) {
              vec2 lens = vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
              float depthShift = projectionMatrix[3][2] * dot(plane.xy, shift / lens) / planeDistance;
              gl_Position.xyz += vec3(shift, depthShift) * gl_Position.w;
            }
          }
        }
      }`);
  };
  material.customProgramCacheKey = () => 'road-screen-width';
  return mesh;
}
