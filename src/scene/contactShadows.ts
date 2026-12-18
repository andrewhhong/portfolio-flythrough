/**
 * Round 7e (BRIEF-tour-visual-round7 B2): contact-hardening sun shadows (PCSS).
 *
 * A miniature photographed under a big soft light: shadows are razor-sharp where an object meets the ground
 * and widen into a soft penumbra the further they fall from it (a lamppost's foot is crisp, a tower's shadow
 * tip is soft). Round 7d used three's PCF: one fixed blur everywhere.
 *
 * three r187 samples PCF maps through a hardware-compare sampler2DShadow, which can't return the occluder's
 * depth that a blocker search needs. So under R7 the renderer uses BasicShadowMap (raw depth, sampler2D) and
 * its getShadow is replaced here:
 *  1. blocker search: the centre plus 8 Poisson-disk taps in a fixed window; none closer than the receiver → fully
 *     lit (most pixels stop here); all of them → umbra;
 *  2. penumbra width = (receiver depth − mean blocker depth) × the light's `shadow.radius`, which Rig.tsx sets
 *     each frame to PCSS_K × depth span ÷ frustum width (UV per unit of light-space depth), so the softness is in
 *     world units whatever the shadow frustum's size;
 *  3. 12-tap Poisson-disk filter of that width, rotated per pixel (interleaved gradient noise), each tap a bilinear
 *     2×2 depth compare (what hardware PCF did for free) so soft edges don't stipple.
 * `?look=r6` keeps PCF untouched.
 */
import { ShaderChunk } from "three";
import { R7 } from "./look";

/** World-space penumbra per unit of occluder-to-receiver distance (the sun's 0.5° gives ~0.009; a miniature's
 *  soft key light is larger): a 30 m building's shadow tip is ~0.75 m soft, its foot crisp. */
export const PCSS_K = 0.025;
/** Ring blockers must be this far (light-space depth, 0–1 over the 850-unit range: ~0.4 units) above the receiver. */
const BLOCKER_EPS = "0.0005";
/** Blocker-search window and the widest penumbra, in shadow texels. */
const SEARCH_TEXELS = 12;

/** The value for `sun.shadow.radius`: UV of penumbra per unit of [0,1] light-space depth. */
export function pcssRadius(depthSpan: number, frustumWidth: number): number {
  return (PCSS_K * depthSpan) / frustumWidth;
}

const PCSS_GET_SHADOW = /* glsl */ `// round 7e: PCSS contact-hardening (scene/contactShadows.ts)

		float pcssIGN( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
		// 12-point Poisson disk (unit radius), rotated per pixel
		vec2 pcssDisk( int i, mat2 rot ) {
			vec2 p = i == 0 ? vec2( -0.326, -0.406 ) : i == 1 ? vec2( -0.840, -0.074 ) : i == 2 ? vec2( -0.696, 0.457 ) :
				i == 3 ? vec2( -0.203, 0.621 ) : i == 4 ? vec2( 0.962, -0.195 ) : i == 5 ? vec2( 0.473, -0.480 ) :
				i == 6 ? vec2( 0.519, 0.767 ) : i == 7 ? vec2( 0.185, -0.893 ) : i == 8 ? vec2( 0.507, 0.064 ) :
				i == 9 ? vec2( 0.896, 0.412 ) : i == 10 ? vec2( -0.322, -0.933 ) : vec2( -0.792, -0.598 );
			return rot * p;
		}

		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {

			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;

			#ifdef USE_REVERSED_DEPTH_BUFFER

				shadowCoord.z -= shadowBias;
				bool inFrustumR = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
				if ( inFrustumR && shadowCoord.z <= 1.0 ) shadow = step( texture2D( shadowMap, shadowCoord.xy ).r, shadowCoord.z );

			#else

				shadowCoord.z += shadowBias;
				bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;

				if ( inFrustum && shadowCoord.z <= 1.0 ) {

					vec2 texel = vec2( 1.0 ) / shadowMapSize;
					float zR = shadowCoord.z;
					float phi = pcssIGN( gl_FragCoord.xy ) * PI2;
					mat2 rot = mat2( cos( phi ), sin( phi ), -sin( phi ), cos( phi ) );

					// 1. blocker search
					vec2 searchR = texel * ${SEARCH_TEXELS.toFixed(1)};
					// the centre tap first: a small blocker (a tree's shadow) must not slip between the sparse ring taps
					float z0 = texture2D( shadowMap, shadowCoord.xy ).r;
					float zSum = z0 < zR ? z0 : 0.0, nB = z0 < zR ? 1.0 : 0.0;
					// ring taps count as blockers only clearly above the receiver: a surface tilted to the light has a
					// depth gradient across the window, and its own texels there would read as occluders
					float zB0 = zR - ${BLOCKER_EPS};
					for ( int i = 0; i < 8; i ++ ) {
						float d = texture2D( shadowMap, shadowCoord.xy + pcssDisk( i, rot ) * searchR ).r;
						if ( d < zB0 ) { zSum += d; nB += 1.0; }
					}

					if ( nB == 0.0 ) {
						shadow = 1.0;
					} else if ( nB == 9.0 ) {
						shadow = 0.0;
					} else {
						// 2. penumbra from the occluder-receiver distance (a texel at contact, the search window at most)
						float pen = clamp( ( zR - zSum / nB ) * shadowRadius, texel.x, searchR.x );
						// 3. filter
						float lit = 0.0;
						for ( int i = 0; i < 12; i ++ ) {
							// bilinear 2×2 depth compare (what hardware PCF did for free), so soft edges don't stipple
							vec2 st = ( shadowCoord.xy + pcssDisk( i, rot ) * pen ) * shadowMapSize - 0.5;
							vec2 fw = fract( st );
							vec2 c0 = ( floor( st ) + 0.5 ) * texel;
							float s00 = step( zR, texture2D( shadowMap, c0 ).r );
							float s10 = step( zR, texture2D( shadowMap, c0 + vec2( texel.x, 0.0 ) ).r );
							float s01 = step( zR, texture2D( shadowMap, c0 + vec2( 0.0, texel.y ) ).r );
							float s11 = step( zR, texture2D( shadowMap, c0 + texel ).r );
							lit += mix( mix( s00, s10, fw.x ), mix( s01, s11, fw.x ), fw.y );
						}
						shadow = lit / 12.0;
					}

				}

			#endif

			return mix( 1.0, shadow, shadowIntensity );

		}

`;

/** Swap the BasicShadowMap getShadow for PCSS (R7 only; before any program compiles). */
export function installContactShadows(): void {
  if (!R7) return;
  const src = ShaderChunk.shadowmap_pars_fragment;
  // three's bundle strips comments, so anchor on code: the BASIC getShadow is the one that reads raw depth; splice
  // from its signature to the brace closing it (after its return)
  const body = src.indexOf("float depth = texture2D( shadowMap, shadowCoord.xy ).r;");
  const a = body < 0 ? -1 : src.lastIndexOf("float getShadow(", body);
  const ret = a < 0 ? -1 : src.indexOf("return mix( 1.0, shadow, shadowIntensity );", body);
  const close = ret < 0 ? -1 : src.indexOf("}", ret);
  if (a < 0 || close < 0) throw new Error("contactShadows: shadowmap_pars_fragment layout changed (three upgrade?)");
  const b = close + 1;
  ShaderChunk.shadowmap_pars_fragment = src.slice(0, a) + PCSS_GET_SHADOW + src.slice(b);
}
