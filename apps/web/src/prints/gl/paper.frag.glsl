#version 300 es
precision highp float;
precision highp int;

uniform sampler2D artwork;
uniform sampler2D coatings;
uniform sampler2D paperTile;
uniform vec3 fibre;
uniform vec2 size;
uniform float camera;
uniform vec3 die;         // relative seam height, sealed end, side fold width
uniform vec4 stock;       // roughness, metallic, diffraction, relief
uniform vec3 core;
uniform vec3 lamp;        // light direction offsets, turn arc (zero at rest)
uniform float seed;
uniform int part;
uniform int wrap;         // 0 card, 1 foil, 2 paper, 3 frosted sleeve

in vec2 vUV;
in vec3 vPosition;
in vec3 vNormal;
in vec3 vSeal;
in vec2 vPanel;
out vec4 fragment;

float grain(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973));
  p3 += dot(p3,p3.yzx + 33.33 + seed);
  return fract((p3.x + p3.y)*p3.z) - .5;
}

// Canvas 'soft-light', sampled in paper units. No full-size intermediate
// blend or readback is needed when a new sheet becomes interactive.
vec3 paperColour(vec3 base, vec2 coord) {
  vec3 tile = texture(paperTile, (coord + fibre.xy) / vec2(textureSize(paperTile, 0))).rgb;
  vec3 d = mix(((16.*base - 12.)*base + 4.)*base, sqrt(base), step(.25, base));
  vec3 intensity = (2.*tile - 1.) * fibre.z;
  return base + min(intensity, 0.) * base * (1. - base) + max(intensity, 0.) * (d - base);
}

// A broad skylight and two soft studio windows. Reflect the same environment
// in all the stamped areas, with increasing blur on uncoated fibres.
float environment(vec3 r, float roughness, float sweep) {
  float d = r.x + r.y*.34;
  // Integrate a wider, dimmer reflection while a panel sweeps through
  // the foil. The settled card retains the original window width.
  float width = .046 + .49*roughness*roughness;
  float blur = width + .36*sweep;
  float left = 1.-smoothstep(.032,.032+blur,abs(d+.55));
  float right = 1.-smoothstep(.011,.011+blur,abs(d-.41));
  float top = 1.-smoothstep(.04,.04+blur,abs(r.y+.54));
  return (.67*left + .94*right + .44*top) * smoothstep(-.06,.5,r.z) * (width / blur);
}

// Inside the pouch the metallic film is cool silver, while uncoated
// paper has a warm kraft lining. The pleat has a dark recessed centre.
vec3 lining(vec2 coord, vec2 panel, float torn) {
  float across = abs(panel.y);
  float streak = .09*sin(coord.x*.073+coord.y*.016) + .04*cos(coord.x*.4+coord.y*.05);
  float fleck = grain(floor(coord))*.045;
  vec3 base = wrap==2 ? vec3(.89,.71,.47) : wrap==3 ? vec3(.65,.79,.86) : vec3(.75,.76,.84);
  if (panel.x > 3.5) {
    float glint = .53+.38*sin(3.14159*across)+streak;
    return base*glint + .12*torn;
  }
  if (panel.x > 1.5) {
    float groove = smoothstep(.02,.38,across);
    float band = smoothstep(.70,.96,across);
    float crease = 1.-smoothstep(.02,.13,abs(across-.57));
    vec3 hue = wrap==2 ? vec3(.58,.36,.22) : vec3(.135,.134,.25);
    float fold = .19*groove+.63*band+.52*crease;
    return hue*(.37+.48*groove)+base*fold*(.65+.12*cos(coord.y*.035)) + fleck;
  }
  float depth = exp(-vSeal.y*.047);
  float shadow = smoothstep(.0,.065,vSeal.x);
  return base * (.24+.56*depth+streak+fleck) * (.48+.52*shadow);
}

void main() {
  vec3 eye = normalize(vec3(0., 0., camera*size.x) - vPosition);
  vec3 light = normalize(vec3(-.31+lamp.x, -.47+lamp.y, 1.));
  vec3 N = normalize(vNormal);
  vec2 coord = vUV*size;

  // Inside the sleeve each exposed rim may be only a couple of pixels.
  // Resolve one softened paper band per sheet instead of subpixel bevels.
  if (part == 5) {
    float ink = .5 + .5*cos(vUV.y * 3.14159);
    float fade = smoothstep(.45,1.8,fwidth(vUV.y));
    vec3 ply = mix(vec3(.32,.24,.19), vec3(.97,.86,.67), mix(ink,.65,fade));
    fragment = vec4(ply*(.86+.1*vPanel.y),1.);
    return;
  }
  if (part == 1) {
    // Exposed tinted core between two warm paper laminates and bevels.
    float edge = abs(vUV.y);
    float fibers = grain(floor(vec2(vUV.x*3520.,vUV.y*14.)));
    float aa = clamp(fwidth(vUV.y)*.54,.045,1.);
    float ply = smoothstep(.23-aa,.23+aa,edge);
    float lacquer = smoothstep(.83-aa,.83+aa,edge);
    vec3 edgeInk = mix(core*.58, vec3(.99,.88,.69), ply);
    edgeInk = mix(edgeInk, vec3(.69,.48,.26), lacquer);
    float cut = .78+.27*max(0.,dot(N,light)) + .10*fibers;
    float gloss = pow(max(dot(normalize(light+eye),N),0.),24.);
    fragment = vec4(edgeInk*cut + .29*gloss,1.);
    return;
  }

  if (vPanel.x > .5) {
    fragment = vec4(lining(coord,vPanel,vSeal.z),1.);
    return;
  }
  vec4 printColor = texture(artwork, vUV);
  if (part == 4) {
    if (printColor.a < .02) discard;
    fragment = vec4(printColor.rgb * printColor.a,printColor.a);
    return;
  }
  vec3 coat = texture(coatings, vUV).rgb;
  float height = coat.r*stock.w + coat.g*.42 - coat.b*.36;
  vec2 slope = vec2(dFdx(height), -dFdy(height));
  float sampling = max(length(fwidth(coord)),.1);
  float turning = smoothstep(0.,.40,lamp.z);
  float fine = (1. - smoothstep(1.4,4.,sampling)) * (1. - .85*turning);
  vec2 grit = vec2(grain(floor(coord*.8)), grain(floor(coord*1.1)+21.));
  float film = 0.;
  float pressure = wrap == 1 ? 1. : (wrap == 3 ? .49 : .19);
  vec3 diffuse = paperColour(printColor.rgb, coord);
  if (part == 2 || part == 3) {
    N = normalize(cross(dFdy(vPosition),dFdx(vPosition)));
    float selvage = 1.-smoothstep(.013,.16,vSeal.x);
    float crimp = 1.-smoothstep(die.y-.008,die.y+.002,min(vUV.y,1.-vUV.y));
    float wave = coord.x*.38+sin(coord.y*.024)*2.;
    N.x += pressure*(selvage * (.073*sin(wave)+.066*cos(wave*.57))+.2*crimp*sin(coord.x*.5712));
    N.y += pressure*selvage*.048*sin(coord.y*.27);
    // Converging diagonal creases run from the crimp into the filled shoulder.
    float y = min(vUV.y,1.-vUV.y);
    float diagonal = vSeal.x - max(0.,y-die.y+.008)*.51;
    float fold = exp(-abs(diagonal)*18.)*(1.-smoothstep(.08,.27,y));
    float ridge = sin(diagonal*127.)+.37*sin(diagonal*271.);
    N.xy += vec2(sign(.5-vUV.x),sign(vUV.y-.5)*.43) * fold * ridge * pressure * .26;
    float glint = pow(.5+.5*cos(wave*.39+vUV.y*9.),6.);
    film = pressure * (fold*.2 + selvage*.13*glint + crimp*.17);
    diffuse *= 1. + pressure*fold*ridge*.2;
    if (wrap==2) diffuse *= .998+grit.x*.035;
    float tear = vSeal.z*(1.-smoothstep(1.,4.8,vSeal.y));
    diffuse = mix(diffuse,vec3(.95,.87,.73),tear);
    if (wrap == 3) diffuse = mix(diffuse,vec3(.80,.83,.87),.065 + selvage*.11);
  }
  N.xy += grit * (.022+.055*coat.r)*fine + slope*min(.51,.27/max(.35,sampling))*(1.-.68*turning);
  N = normalize(N);
  float NdotL = max(0.,dot(N,light));
  float NdotV = clamp(dot(N,eye),.0,1.);
  vec3 H = normalize(eye+light);
  vec3 ray = reflect(-eye,N);
  ray.xy -= lamp.xy*.86;

  // Spot foil uses a bounded GGX lobe plus the reflected panels. Uncoated
  // areas retain their printed values, even in grazing light.
  float metal = coat.r*stock.y;
  float smoothCoat = max(coat.g, metal);
  float rough = mix(stock.x, .21, smoothCoat);
  float a = max(.035,rough*rough + .15*turning);
  float NoH = max(dot(N,H),0.);
  float d = NoH*NoH*(a*a-1.)+1.;
  float distribution = a*a / max(.0001,d*d);
  float k = (rough+1.)*(rough+1.)*.125;
  float geometry = NdotV / max(.001,NdotV*(1.-k)+k);
  float fresnel = .04 + .96*pow(1.-NdotV,5.);
  float sparkle = environment(ray,rough,turning);
  float intensity = (1.-stock.x)*.068 + (wrap==1?.058:0.) + film;
  float spec = (distribution*.003 + sparkle)*geometry;
  vec3 result = diffuse * (.86 + .159*NdotL + .035*height);
  vec3 reflection = vec3(1.,.973,.921);
  if(stock.z>0. && metal>0.){
    vec2 iridescence = coord*vec2(.018,.008);
    float phase = 8.*ray.x+5.*ray.y+iridescence.x+iridescence.y;
    reflection = .71+.29*cos(vec3(0.,2.094,4.189)+phase);
  }
  float luminance = dot(diffuse,vec3(.23,.67,.1));
  vec3 pigment = mix(diffuse,reflection,.65);
  result += (spec*intensity + fresnel*.065) * (1.-.54*metal);
  result += coat.g * spec * .26;
  result = mix(result,result*(.77+.095*NdotL)+pigment*(.82*spec + .24*fresnel)*(.36+.64*luminance),metal);
  if (printColor.a < .02) discard;
  // Feather only the escaping tail of the sleeve, beyond the printed die.
  float tail = (part==2) ? 1.-smoothstep(.49,.60,vPosition.y/size.y) : 1.;
  float coverage = tail * printColor.a;
  fragment = vec4(clamp(result,0.,1.)*coverage,coverage);
}
