#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 position;
layout(location = 1) in vec2 uv;
layout(location = 2) in vec3 surface;

uniform vec2 size;
uniform vec3 die;         // relative seam height, sealed end, side fold width
uniform float margin;
uniform float camera;
uniform vec4 pose;        // yaw, pitch, flex, camera distance multiplier
uniform vec4 opening;     // tear, direction, slip, half depth of the pouch
uniform vec3 tear;        // travel, bend transition, drop of the open lip
uniform vec4 insert;      // centre Y, card thickness, half stack height, exposed top bevel
uniform int part;         // 0 face, 1 rim, 2 sleeve, 3 strip, 4 enclosed card, 5 enclosed rim

out vec2 vUV;
out vec3 vPosition;
out vec3 vNormal;
out vec3 vSeal;
out vec2 vPanel;

mat3 rotatePaper() {
  float cy = cos(pose.x), sy = sin(pose.x);
  float cx = cos(pose.y), sx = sin(pose.y);
  return mat3(cy,sy*sx,-sy*cx, 0.,cx,sx, sy,-cy*sx,cy*cx);
}

void main() {
  vec3 p = position;
  vec3 normal = surface;
  vec2 local = p.xy / size * 2.;
  vSeal = vec3(0.);
  vPanel = vec2(0.);
  vUV = uv;
  if (part <= 1) {
    // Elastic camber along the long edge. Use its derivative for lighting.
    float curl = 16. * pose.z;
    p.z += curl * (1. - local.x*local.x);
    normal.x += normal.z * 4. * curl * local.x / size.x;
  } else if (part >= 4) {
    // One neutral back over the individual cut rims. The whole stack
    // shares the wrapper's camera, including while the seal is dragged.
    float depth = insert.z - .5*insert.y - float(gl_InstanceID)*insert.y;
    p.z += depth;
    p.y += insert.x + (p.z - insert.z) * insert.w;
    vPanel.y = p.z / insert.z;
  } else {
    float edge = min(uv.x,1.-uv.x);
    float shoulder = min(uv.y,1.-uv.y);
    float seal = smoothstep(die.y, die.y + (uv.y<.5 ? .037 : .016), shoulder);
    float side = 1.-smoothstep(0.,die.z,edge);
    float layer = position.z;
    float front = .5+.5*layer;
    float crinkle = sin(uv.y*32.+uv.x*9.) + .4*sin(uv.y*43.-uv.x*27.);
    float inset = seal * side * (14. + crinkle*1.6);
    p.x += sign(.5-uv.x) * inset;
    vUV.x = clamp(p.x / size.x + .5, .021*seal, 1.-.021*seal);
    float crown = 6.*(1.-local.x*local.x)*(1.-local.y*local.y);
    p.z = layer * mix(1.35, opening.w*(1.-.20*side) + crown + side*crinkle*2.,seal);
    // The pleat tapers into the flat sealed ends. Outer edges match
    // the two skins exactly, including their wrinkles.
    float ridge = 1.-abs(layer);
    p.x += sign(.5-uv.x)*seal*side*ridge*(23.*ridge-12.);
    float along = opening.y > 0. ? uv.x : 1.-uv.x;
    float lifted = max(0., opening.x * tear.x - along);
    float torn = smoothstep(0., .048, lifted);
    float gape = smoothstep(0.,tear.y,lifted);
    float atMouth = exp(-surface.y/118.);
    float lip = surface.z*torn;
    // Roll each cut edge inward. Front and rear never form a solid cap.
    p.z -= layer * lip * 6.;
    p.y += (part == 3 ? 1. : -1.) * lip * (7.-2.*lip);
    if (part == 3) {
      // Turn the two freed layers about the same crease in the strip.
      float theta = lifted * .66;
      float arc = size.x / .66;
      float lift = (1.-cos(theta)) * arc;
      p.x += opening.y * (lifted*size.x - sin(theta)*arc);
      // With no cards left in the freed portion its two films fold
      // together. Keep the still-attached end at the full cavity depth.
      p.z = mix(p.z, layer * (1.35 + 6.*seal), gape);
      float angle = -.84*min(1.,lifted);
      float hinge = size.y*(die.x-.5);
      vec2 arm = mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*vec2(p.y-hinge,p.z);
      p.y = hinge+arm.x-.31*lift-17.*torn-opening.z*size.y*.51;
      p.z = arm.y+.86*lift+8.*torn;
    } else {
      // Peel the printed lip down, leaving a pocket of visible lining
      // behind the cards. The opposite edge stays attached until torn.
      float curl = gape*atMouth;
      p.z += layer*curl*(18.+6.*sin(uv.x*8.));
      p.y += curl*mix(-13.,tear.z,front);
      p.y += opening.z * size.y * 1.13;
      p.x += opening.z * (24.+local.y*9.)*opening.y;
    }
    vSeal = vec3(edge, surface.y, torn);
    vPanel = vec2(surface.x, surface.x>3.5 ? layer*surface.z : layer);
    normal = vec3(0.,0.,1.);
  }
  mat3 rotation = rotatePaper();
  vNormal = rotation * normal;
  vPosition = rotation * p;
  float perspective = pose.w - vPosition.z / (camera * size.x);
  gl_Position = vec4(vPosition.xy * vec2(2.,-2.) / (size * margin), -vPosition.z / 1500., perspective);
}
