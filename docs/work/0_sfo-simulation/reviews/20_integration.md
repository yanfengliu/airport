# Road visibility across zoom

## Target

Initial staged tree `4871751b9d1d5eace649e9e65573559bb8ed0aad`, compared with `5377b50`. The corrected tree is `bb9448732387be1e2863405efdd6599f2eadb253`.

## Reviewers and coverage

An independent reviewer inspected the projected width, depth, close-range geometry, GPU cost and rendered-pixel measurement. The coordinator exercised the actual camera and measured exposed road coverage in the built application.

## Reports

The original airport rendered the road network at every distance, but thin pavement could project below a pixel. The first correction widened projected asphalt perpendicular to its length, with the original depth retained at each expanded edge.

## Findings and disposition

At a shallow camera angle, the original depth at the widened edge could put pavement behind the ground. The renderer now corrects perspective depth against the actual road plane, including ramps. The original width test only took the median. It now checks the longest consecutive run of weak columns and tests an 85-degree camera tilt.

## Verification

The independent recheck compared the corrected shader with a separate ray and plane intersection for 112 widened positions on Adrian Road and a sloped ramp. The largest normalized depth error was below 3 × 10⁻¹⁶. The three-distance GPU check also measures the pavement under an opaque foreground surface. Raw browser evidence is in the ignored road-zoom artifacts.

At 85 degrees, testing the actual street and ground separately from the foreground buildings gave 0 pixels on the old build, 0.75 on the first width correction and 1.50 with the depth repair. With the normal scene intact, foreground geometry covered most of this stretch. Moving the opaque foreground over the full strip hid it completely. At both Overview and maximum zoom, the corrected open strip contained zero weak columns.

## Round outcome

The independent reviewer found both original findings addressed on the corrected revision.
