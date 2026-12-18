/**
 * Aerial perspective (round 3, BRIEF-tour-visual-round3 §2 "atmosphere / aerial perspective with distance"). The
 * beats' linear fog (each beat palette's fogNear / fogFar) only blends to the fog colour near the far plane;
 * real air takes contrast and saturation out of everything long before it hides it. Patched into three's fog
 * chunk (every lit material that uses scene fog), before any program compiles:
 *  - a haze term that starts at a quarter of the fog distance, growing with depth^1.4;
 *  - with it, colours lose saturation toward their luminance and shadows lift toward the fog colour (the
 *    blue-grey veil over a distant city), then the beat's own fog on top, as before.
 * Round 6 (B3): the haze starts closer and is stronger, with a cool in-scattered tint (distance reads by depth in
 * the aerials, not just at the horizon).
 * `?look=r1` / `?look=r2`: three's chunk untouched.
 */
import { ShaderChunk } from "three";
import { R3, R6 } from "./look";

let done = false;
export function installAerialPerspective(): void {
  if (done || !R3) return;
  done = true;
  ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
		float hazeK = fogFactor;
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		float hazeK = pow( clamp( ( vFogDepth - fogNear * ${R6 ? "0.12" : "0.25"} ) / max( fogFar - fogNear * ${R6 ? "0.12" : "0.25"}, 1e-3 ), 0.0, 1.0 ), ${R6 ? "1.15" : "1.4"} );
	#endif
	{
		float lum = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( lum ), ${R6 ? "0.55" : "0.45"} * hazeK );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, max( gl_FragColor.rgb, fogColor * 0.9 ), ${R6 ? "0.6" : "0.5"} * hazeK );${R6 ? `
		// round 6: in-scattered skylight: distance cools and lifts toward a bluer veil than the fog colour itself
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor * vec3( 0.9, 0.97, 1.1 ), 0.18 * hazeK );` : ""}
	}
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;
}
