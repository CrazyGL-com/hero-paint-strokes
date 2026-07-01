import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import * as React from 'react';
import CrazyGLWrapper, { useContent, useHeroAnimationFrame, useHeroReady } from '@crazygl/core';
import metadata from './metadata.json';
import './style.css';
/* ─────────────────────────────────────────────────────────────────────────
   Paint Strokes — oil-paint sweeps with bristle texture.

   Each stroke is a parametric two-harmonic curve y(x). For a fragment
   we compute the perpendicular distance to that curve (corrected for
   slope) plus an along-stroke coordinate, then build the look from:

     • body  — Gaussian band whose width modulates along the stroke so
               the line tapers and thickens like a real brush.
     • bristle — high-frequency along-stroke noise multiplying the body
               so each stroke shows striations from the brush hairs.
     • gloss — narrow off-centre band brightened where bristle ridges
               peak, giving the impasto-style wet highlight.
     • end-fade — strokes don't span the whole canvas; they enter and
               exit smoothly at per-stroke x ranges.
   ───────────────────────────────────────────────────────────────────────── */
const VERT = `#version 300 es
in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;
const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;

uniform vec2  u_resolution;
uniform float u_time;
uniform vec2  u_input;
uniform float u_inputActive;

uniform vec3  u_canvasColor;
uniform vec3  u_a;
uniform vec3  u_b;
uniform vec3  u_c;
uniform float u_strokeCount;
uniform float u_thickness;
uniform float u_speed;
uniform float u_gloss;

const float TAU = 6.28318530718;

float hash21(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}

void main() {
	vec2 res = u_resolution;
	vec2 fragUV = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);
	float aspect = res.x / min(res.x, res.y);

	vec3 col = u_canvasColor;

	int n = int(u_strokeCount);
	for (int i = 0; i < 10; i++) {
		if (i >= n) break;
		float fi = float(i);

		// Stroke baseline spread across the frame.
		float baseY = mix(-0.40, 0.40, fi / max(float(n - 1), 1.0));
		// Per-stroke phase + slow time drift.
		float ti = u_time * u_speed * (0.35 + 0.25 * fract(fi * 0.31));
		// Two-harmonic curve y(x) so strokes don't read as pure sines.
		float k1 = 1.6 + 0.5 * fract(fi * 0.21);
		float k2 = 4.1 + 0.7 * fract(fi * 0.47);
		float ph1 = fi * 1.31, ph2 = fi * 0.79;
		float yCurve = baseY
			+ 0.11 * sin(fragUV.x * k1 + ph1 + ti * 0.9)
			+ 0.05 * sin(fragUV.x * k2 + ph2 + ti * 1.4);
		// Tangent slope = dyCurve/dx.
		float slope = 0.11 * k1 * cos(fragUV.x * k1 + ph1 + ti * 0.9)
		            + 0.05 * k2 * cos(fragUV.x * k2 + ph2 + ti * 1.4);
		// Slope-corrected perpendicular distance.
		float perp = (fragUV.y - yCurve) / sqrt(1.0 + slope * slope);
		// Along-stroke coord ≈ x.
		float along = fragUV.x;

		// Per-stroke entry/exit ranges so strokes don't span the whole
		// width. Each begins and ends at slightly different x.
		float xStart = -0.95 * aspect + 0.20 * sin(fi * 2.7);
		float xEnd   =  0.95 * aspect - 0.20 * cos(fi * 1.9);
		float endFade = smoothstep(xStart, xStart + 0.20, fragUV.x)
		              * smoothstep(xEnd,   xEnd   - 0.20, fragUV.x);
		if (endFade < 0.005) continue;

		// Variable thickness — strokes taper along their length.
		float thickVar = 0.55 + 0.45 * sin(along * 3.5 + fi * 1.7);
		float bandW = 0.038 * u_thickness * thickVar;
		// Hard-edged body using smoothstep so paint reads as opaque
		// pigment, not a Gaussian glow.
		float perpAbs = abs(perp);
		float body = (1.0 - smoothstep(bandW * 0.55, bandW * 1.05, perpAbs))
		             * endFade;

		// Bristle striations — fixed in space, parallel to the stroke
		// (so they vary across perp, not along the stroke). Two octaves
		// give an irregular, hair-like pattern rather than even stripes.
		float bristleA = sin(perp * 240.0 + fi * 5.0);
		float bristleB = sin(perp * 95.0  + fi * 3.0
		                     + 0.7 * sin(along * 6.0 + fi));
		float bristle = 0.5 + 0.5 * (0.6 * bristleA + 0.4 * bristleB);
		bristle = clamp(bristle, 0.0, 1.0);
		// Bristles modulate body density 0.55..1.0 — strong enough to
		// show as physical streaks, but never punching holes through.
		body *= 0.55 + 0.45 * bristle;

		// Gloss band — thin off-centre highlight, ONLY where bristle
		// ridges land. Subtle so paint reads as glossy, not glowing.
		float glossDist = perp - bandW * 0.20;
		float gloss = (1.0 - smoothstep(bandW * 0.05, bandW * 0.30, abs(glossDist)))
		              * pow(bristle, 3.0) * endFade;

		// Per-stroke tint cycles A → B → C.
		float ttint = fract(fi * 0.31);
		vec3 tint;
		if (ttint < 0.5) tint = mix(u_a, u_b, ttint * 2.0);
		else             tint = mix(u_b, u_c, (ttint - 0.5) * 2.0);

		// Composite — body lays the wet-paint colour over previous
		// strokes (painter's algorithm); gloss adds the impasto bright.
		col = mix(col, tint, clamp(body * 0.98, 0.0, 1.0));
		// Gloss is mixed (not added) so it doesn't blow out colour —
		// it lifts the local pixel toward white instead of glowing.
		col = mix(col, vec3(1.0), clamp(gloss * 0.30 * u_gloss, 0.0, 1.0));
	}

	// Vignette + grain.
	float vr = length(fragUV);
	col *= 1.0 - smoothstep(0.65, 1.45, vr) * 0.40;
	uvec2 g = uvec2(gl_FragCoord.xy) ^ uvec2(uint(u_time * 71.41));
	g = g * 1664525u + 1013904223u;
	g.x += g.y * 1664525u; g.y += g.x * 1664525u; g ^= (g >> 16u);
	col += (float(g.x & 0xFFu) / 255.0 - 0.5) * 0.012;

	outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;
function parseHex(hex) {
    const h = hex.replace('#', '');
    const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(f, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function compile(gl, t, s) {
    const sh = gl.createShader(t);
    gl.shaderSource(sh, s);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error('[paint-strokes]', gl.getShaderInfoLog(sh));
        throw new Error('compile');
    }
    return sh;
}
function PaintStrokesHero(props) {
    const { size, input, reducedMotion, canvasColor = '#1a0d2a', strokeA = '#ff6cd1', strokeB = '#5cf2ff', strokeC = '#ffd9a4', strokeCount = 6, thickness = 1, speed = 0.4, gloss = 1, } = props;
    const content = useContent(props);
    useHeroReady(props);
    const canvasRef = React.useRef(null);
    const glRef = React.useRef(null);
    const programRef = React.useRef(null);
    const uRef = React.useRef({});
    React.useEffect(() => {
        const c = canvasRef.current;
        if (!c)
            return;
        const gl = c.getContext('webgl2', { antialias: false, alpha: false });
        if (!gl)
            return;
        glRef.current = gl;
        try {
            const p = gl.createProgram();
            gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
            gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAG));
            gl.linkProgram(p);
            if (!gl.getProgramParameter(p, gl.LINK_STATUS))
                throw new Error('link');
            programRef.current = p;
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(p, 'a_position');
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            for (const n of ['u_resolution', 'u_time', 'u_input', 'u_inputActive', 'u_canvasColor', 'u_a', 'u_b', 'u_c', 'u_strokeCount', 'u_thickness', 'u_speed', 'u_gloss']) {
                uRef.current[n] = gl.getUniformLocation(p, n);
            }
            gl.useProgram(p);
        }
        catch { }
    }, []);
    React.useEffect(() => {
        const c = canvasRef.current, gl = glRef.current;
        if (!c || !gl)
            return;
        const dpr = Math.min(size.dpr, 2);
        const w = Math.max(1, Math.floor(size.width * dpr)), h = Math.max(1, Math.floor(size.height * dpr));
        if (c.width !== w)
            c.width = w;
        if (c.height !== h)
            c.height = h;
        gl.viewport(0, 0, w, h);
    }, [size.width, size.height, size.dpr]);
    const eff = reducedMotion ? 0 : speed;
    useHeroAnimationFrame(props.rootRef, ({ elapsed }) => {
        const gl = glRef.current, p = programRef.current, c = canvasRef.current;
        if (!gl || !p || !c)
            return;
        gl.useProgram(p);
        const u = uRef.current;
        const [cR, cG, cB] = parseHex(canvasColor);
        const [aR, aG, aB] = parseHex(strokeA);
        const [bR, bG, bB] = parseHex(strokeB);
        const [c2R, c2G, c2B] = parseHex(strokeC);
        gl.uniform2f(u.u_resolution, c.width, c.height);
        gl.uniform1f(u.u_time, elapsed);
        gl.uniform2f(u.u_input, input.x, 1 - input.y);
        gl.uniform1f(u.u_inputActive, input.active ? 1 : 0);
        gl.uniform3f(u.u_canvasColor, cR, cG, cB);
        gl.uniform3f(u.u_a, aR, aG, aB);
        gl.uniform3f(u.u_b, bR, bG, bB);
        gl.uniform3f(u.u_c, c2R, c2G, c2B);
        gl.uniform1f(u.u_strokeCount, strokeCount);
        gl.uniform1f(u.u_thickness, thickness);
        gl.uniform1f(u.u_speed, eff);
        gl.uniform1f(u.u_gloss, gloss);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    return (_jsxs(_Fragment, { children: [_jsx("crazygl-stage", { style: { background: canvasColor }, children: _jsx("canvas", { ref: canvasRef, className: "crazygl-paint-strokes-canvas", "aria-hidden": "true" }) }), _jsx("crazygl-content", { children: content.node })] }));
}
export default function PaintStrokes(props) {
    return _jsx(CrazyGLWrapper, { hero: PaintStrokesHero, metadata: metadata, ...props });
}
export { metadata };
