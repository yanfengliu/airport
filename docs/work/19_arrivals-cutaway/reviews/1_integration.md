# Review 1: integration

## Target

The reviewed base was `b8e18863c1f104e12dc179908e5e20caf8da8ea3`. The paths below in `e8aac6ce6c8e297eedc469bf26edcc689e3b1100` reproduce the reviewed contents byte for byte. The change to `test/mapped-baggage-claim.test.ts` matches `mock.patch` with SHA-256 `bcce20f495dc1f5d46ebf5118989b9c5746628c05d8a1cf4daf6530309f8d809`. The cumulative diff under `src`, `test` and `tools` excluding `src/app/inspect.ts` and `test/passenger-picking.test.ts` matches `combined.patch` with SHA-256 `5929e86c8aa915d908177d3c31cb9033984660ca2a68290e7e8bd59317eb0d92`.

## Reviewers and coverage

The same independent local reviewer checked the test fixture, its failure and the rerun against the earlier review. I ran the gates.

## Reports

### Local Codex reviewer

No material findings. I verified the combined diff under src, test and tools against the same base. Its SHA-256 is 5929e86c8aa915d908177d3c31cb9033984660ca2a68290e7e8bd59317eb0d92. Excluding the mapped baggage claim test reproduces the previously reviewed patch exactly. The sole addition in the fixture patch bcce20f495dc1f5d46ebf5118989b9c5746628c05d8a1cf4daf6530309f8d809 supplies the missing stroke() method on the canvas stub. Assertions and text recording are unchanged. The reproduction log shows the missing method and the fixed log records all four tests passing. I did not rerun tests.

## Findings and disposition

The reviewer found no material issue. The visual run then exposed a separate picking issue during the walk to the arrivals curb. [Review 2](2_integration.md) covers its fix.

## Verification

The four baggage claim checks ran and passed. Type checking, build, audit and all 1,559 tests passed. The GPU sweep produced 87 captures and 10 performance samples. Of 67 controls, 66 passed. One click out of 339 on traveller 10510 selected a bag instead.

## Round outcome

The canvas fixture needed no further change. The curb walk needed a picking fix.
