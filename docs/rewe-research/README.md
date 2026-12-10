# Từ Twinport đến REWE — quyết định kỹ thuật ngày 10/12/2026

## Quyết định cho đội kỹ thuật

**Xây đường kiểm chứng một hợp đồng hành vi trước.** Với một API được chọn, agent phải lấy được một ca chạy lại được, sửa bản port bằng chính coding agent đang dùng, rồi giao cho trình kiểm tra độc lập xác nhận đúng phiên bản mã, đúng hợp đồng, đủ các ca bắt buộc. Bắt đầu ở ranh giới giữa hai hàm. Chưa có cơ sở đầu tư ngay vào framework rewrite nguyên dự án, thêm nhiều cặp ngôn ngữ hoặc lấy graph làm điều kiện bắt buộc của REWE.

| Câu hỏi quyết định | Căn cứ và hành động |
|---|---|
| Twinport đang thua ở đâu? | Trên 12 **hàm** đã chấm, toolkit tăng từ 4 lên 7 hàm đạt nhưng tốn thêm 79,5% USD ước tính và 34,5% tổng thời gian agent. Ngay cả USD/hàm đạt cũng tăng nhẹ, từ 1,12 lên 1,15. Chỉ 3/12 lượt toolkit chạy xong MCP gate. Chín lượt còn lại lỗi ở plan. Rủi ro thứ hai nằm trong chính oracle: một bản Go đạt 118/118 ca vẫn trả sai cho một ngày hợp lệ. |
| Làm gì trước? | Cho phép kiểm tra **một symbol trực tiếp**, có đường CLI ngoại tuyến khi MCP lỗi. Sinh ra input, expected/actual, lệnh replay và danh sách nghĩa vụ còn thiếu trong một phản hồi ngắn. Sửa niêm phong của gate ở lớp nhận kết quả/CI. Chạy bộ ca thử adapter trước khi tiêu token sửa code. Dùng CLI, MCP và Skill làm ba cửa vào cùng một bộ kiểm tra. |
| Relate có thể đóng góp gì? | Đang có một đường đi kiểm tra được từ caller `format` qua `isValid` tới bản Go, gate và phản ví dụ `1e21`. Giá trị giả định là agent chọn được **đúng phép replay tiếp theo** trong một ngân sách context nhỏ. Chấm bằng số regression phải tìm được, token và thời gian đến bản sửa đạt. Việc lưu và đọc lại đường đi đã chạy thật. Lợi ích với agent cần thí nghiệm riêng. |
| Điều gì sẽ làm ta đổi quyết định? | Trước tiên chạy hai port có sẵn trên cùng trace, rồi thêm ngày năm 0001. Đợt này đã tái hiện một lỗi mà gate cũ cho qua với chi phí model bằng 0. Tiếp theo, đặt truy vấn Relate cạnh `rg` + đọc JSON trên cùng corpus, cùng trần context. Nếu bản phẳng tìm cùng witness, chọn đúng lệnh và sửa được với chi phí tương đương, giữ bản phẳng. Nếu sửa contract/adapter làm biến mất phần lớn “regression”, ưu tiên oracle trước khi tối ưu agent. |

Mốc có thể nói với người dùng hôm nay là **đúng trên trace X theo policy Y**. Một lời hứa ở cấp dự án cần thêm manifest API công khai, oracle cho chuỗi tương tác, quy tắc xử lý I/O và hành vi được phép thay đổi. Báo cáo dùng “đã đo” cho phép chạy hoặc artifact đã kiểm tra, “suy luận” cho giải thích từ evidence và “đề xuất” cho công việc chưa chấm.

## 1. Bảng điểm có thể tái lập đến đâu?

**Đã đo.** HEAD kiểm tra là `af24bfb8f6f6d272e15c729c83abec14ecbd295c` trên `feat/twinport`. Hai tệp trạng thái task Kiro có chỉnh sửa sẵn trong working tree. Commit cố định task/split là `6c2fdc4`, trước lần chạy đầu. Toolkit khi chạy là `40cca41decb64b9ca843af4ef99de2336182d505`, ngày 09/12 UTC. Task-set SHA-256 là `caa2025d256b3db7c238590cf3cd8aa90e752872dd65c150549eb04eba666324`. Bản chấm `twinport-scorer/2` xuất hiện ở `bd45b6b`, sửa cách gọi hàm Go variadic và đối số nil bị lược. Các bản port đã giữ được **chấm lại**, không gọi lại model. Evidence công bố ở `7e8618d`, trang benchmark ở `177a33c`, README mới ở `9c04f29`. Đây là ba thời điểm khác với thời điểm agent sinh code. [Bảng gốc](../evidence/bench/benchmark-table.md) · [Ghi chú công bố](../evidence/bench/README.md) · [Nhật ký iteration](../evidence/loop/iteration-log.jsonl)

27 task trong manifest, 15 Dev, 12 Test. Có 45 record Iteration 1. Test đủ 12 cặp chạy, mỗi cặp ngôn ngữ có 3 hàm, mỗi nhánh chạy một lần. Dev có 7 cặp đầy đủ và 7 lượt chỉ chạy toolkit, còn một task thiếu trace. Trên **7 cặp Dev** số đạt là 5 → 4. Mỗi cặp Test có cùng prompt digest và snapshot digest, Codex CLI 0.172.0, yêu cầu `gpt-6.2-sol`, effort `high`, giới hạn 1.200 giây. Cả 24 lượt thoát 0. Không lượt Test nào ghi được tên model do provider trả về. Token budget ghi `not enforced`. Sáu hàm Test thuộc CPython, ba thuộc date-fns, ba thuộc ba repo JS. “Giữ kín” áp dụng cho lần lịch sử. Trace Test đã được công bố và các họ upstream có mặt ở cả hai split. [Task set](../../bench/task-set.json) · [Run records](../evidence/bench/run-records.jsonl) · [Quy tắc prompt](../../src/bench/prompt.ts)

| Đã đo trên Test | Codex | Codex + Twinport | Diễn giải |
|---|---:|---:|---|
| Hàm đạt / 12 | 4 | 7 | +25 điểm phần trăm. 4 cùng đạt, 3 chỉ toolkit đạt, 5 cùng trượt. McNemar exact hai phía p = 0,25, chỉ có 3 cặp bất đồng. |
| Build đạt / 12 | 12 | 12 | Cột ported source tests là 0/0 cho cả hai. 12 task đều thiếu suite đã commit cho chỉ số đó. |
| Case lệch / 3.108 case đã replay | 1.191 | 610 | Giảm 48,8%. 12 trace có 3.162 entry mỗi nhánh, 54 entry không ghi được observation ở roundToNearestMinutes. |
| Hàm exit 0 nhưng trượt scorer / 12 | 8 | 5 | Proxy của báo xong sai. Không chứng minh agent đã phát biểu “xong” trong cả 24 hội thoại. |
| Input token / trong đó cached | 18.509.274 / 17.806.976 | 43.653.309 / 42.609.024 | Input tăng 135,8%. |
| Output token | 130.117 | 170.176 | Tăng 30,8%. |
| Tổng USD ước tính | 4,4865 | 8,0512 | +3,5648 USD. Giá quy đổi theo snapshot trong repo, chạy bằng gói Team. |
| Tổng USD / số hàm đạt | 1,1216 | 1,1502 | Bao gồm tiền của các hàm trượt trong tử số. |
| Tổng giây agent trong bảng | 5.844 | 7.862 | Số này cộng từng run, gồm cả lượt trượt và các run chồng thời gian. Không phải time-to-qualified-port. |

| Cặp | Hàm đạt Codex → toolkit | Case lệch | USD ước tính |
|---|---:|---:|---:|
| JS → TS | 3 → 3 | 0 → 0 | 0,778 → 1,825 |
| Python → Go | 0 → 1 | 772 → 468 | 0,863 → 2,019 |
| Python → TS | 0 → 0 | 144 → 142 | 1,187 → 2,031 |
| TS → Go | 1 → 3 | 275 → 0 | 1,659 → 2,177 |

**Đơn vị của “escaped”.** `src/bench/scorer.ts:226–249,269–290` đếm divergence của từng lần replay Case theo môi trường của trace trong port cuối, khi run được coi là claimed done. `scripts/bench-rescore.ts:89–94` dùng exit code 0 làm tín hiệu. Một nguyên nhân có thể bị đếm hàng trăm lần qua nhiều input, zone hoặc locale. Hai lần chạy target dùng để phát hiện nondeterminism, không nhân đôi số bug. Các lỗi build, refusal hay run có exit khác 0 cần cột riêng. Scorer dùng gate với `stubHits: []` và ghi điểm source tests riêng. Trên Dev có ví dụ parity và chỉ đạt 2/3 source tests cùng lúc. Project scorer phải bắt buộc **tất cả** nghĩa vụ đã chốt. [Scorer](../../src/bench/scorer.ts) · [Rescore](../../scripts/bench-rescore.ts) · [Record đầu tiên](../evidence/bench/run-records.jsonl)

**Các kết luận nhạy với scorer.** V1 có 3/11 baseline được chấm đạt, thiếu một score, và 4/12 toolkit đạt. V2 cho 4/12 và 7/12. Điểm `getDecade` đổi ở cả hai nhánh, `differenceInCalendarDays` và `roundToNearestMinutes` đổi ở toolkit. Cả hai ca sau ghi MCP plan bị đóng transport, không có gate thành công. Trong ba ca chỉ toolkit đạt, chỉ `rgb_to_hls` có MCP gate hoàn tất. Hai gate thành công còn lại là `prettyMilliseconds` và `ms parse`, baseline cũng đạt. `divergencesCaught=0` là số phát hiện trung gian có evidence được định danh và xác nhận biến mất ở port cuối. Điều này không định danh được nguyên nhân toolkit hơn baseline. [Transcript differenceInCalendarDays, dòng 13](../evidence/bench/transcripts/1c002033-cb8d-496d-a8c1-b31a792c2572.jsonl) · [roundToNearestMinutes, dòng 5](../evidence/bench/transcripts/870f333b-9e1f-4f9b-9545-4f0688fb4dad.jsonl) · [rgb_to_hls, dòng 56](../evidence/bench/transcripts/e1858ec9-e8a3-46f2-9149-730991c92972.jsonl)

**Chi phí tăng ở đâu?** Theo `bench/prices.json:11–18` và `src/bench/run-record.ts:41–54`, trong 3,565 USD tăng thêm thì 2,480 USD là cached input, 0,684 USD input chưa cache, 0,401 USD output. Khoảng 70% phần tăng là đọc token đã cache. Chín lượt thiếu gate gặp lỗi plan, năm lượt chờ timeout tới 300 s. Đây là bằng chứng về thời gian chờ và lượng context, chưa đủ quy tiền của từng tool, xác định token nào do SIE, hay coi thời gian chờ là thời gian model tính phí. Cần span cho mỗi tool với số byte trả về, token thực của lượt model kế tiếp, cache hit, startup/queue/CPU, retry và điểm sửa đầu tiên. Tách chi phí SIE/provider phụ, compute và tiền mặt gói thuê bao khỏi giá quy đổi token. [Giá của lần chạy](../../bench/prices.json) · [Cách tính](../../src/bench/run-record.ts)

Split dùng seed 20261209, recorder held-out dùng seed 7. Recorder held-out và fuzzer sản phẩm dùng chung implementation và Type_Map. Đổi seed làm khác phần ngẫu nhiên, nhưng các giá trị trong Edge_Set vẫn có thể trùng. Để biết độ mới của oracle, cần công bố tỷ lệ trùng theo canonical input + môi trường, loại ca sinh và phân bố các miền chưa có trong visible tests. Ba lượt MCP gate thành công trong Test dùng trace riêng không có real input. [Held-out recorder, dòng 245](../../scripts/held-out-record.ts) · [Trace manifest](../../bench/held-out-manifest.json)

### Chẩn đoán cả năm ca toolkit trượt

Các record ở dòng 18, 19, 35, 37, 39 của JSONL. Đối chiếu transcript public với port và `held-out-divergences.json` giữ tại `%LOCALAPPDATA%/twinport-bench/private/test-split/<runId>/`. Cả năm đều build được, MCP plan timeout rồi agent dùng kiểm tra cục bộ. Sau đây là các nhóm sai lệch của snapshot cuối. Việc lỗi plan **gây ra** từng lỗi ngữ nghĩa vẫn là giả thuyết. Chẩn đoán private được tạo lúc chấm ban đầu, không phải mọi tệp chẩn đoán đều được v2 viết lại. Với năm dòng này, tổng đếm khớp điểm v2. Đội khác có thể tái tạo bảng từ Git, còn chấm lại chính các port này cần đủ mã port/snapshot private.

| Hàm, run ID rút gọn | Lệch / replay | Phát hiện cụ thể | Việc cần kiểm tra trước khi yêu cầu agent sửa |
|---|---:|---|---|
| Py→Go `calendar.leapdays`, `562f3e21` | 224/250 | Tham số Go `int64` không nhận được input bool/float/str/null của harness. Python cho `(1, False) → -1`. | Dùng bảng invocation phân biệt không gọi được hàm với sai giá trị. Chốt bool có nằm trong miền API cần giữ không. |
| Py→Go `calendar.monthrange`, `f3d0097f` | 244/254 | 224 ca không gọi được. 20 ca lỗi tháng như `(2004,0)` có thông điệp tương ứng nhưng lớp `IllegalMonthError` thiếu ánh xạ sang lỗi Go. | Cho oracle tự kiểm tra kiểu, lớp con và chính sách so lỗi. Nếu caller bắt lớp riêng thì phải có test caller. |
| Py→TS `_check_date_fields`, `c8c8bb74` | 18/356 | 6 ca Python TypeError nhưng TS trả kết quả, 12 ca TypeError thành RangeError. Ví dụ Python phân biệt `10.0` với `10`, phía TS coi số nguyên trị là nguyên. | Gọi qua đúng ranh giới API. Xác định có cần mang type tag ở wire để bảo toàn hợp đồng. |
| Py→TS `hsv_to_rgb`, `35fd43fb` | 114/356 | 108 khác tag giá trị float/int, 6 ca OverflowError thiếu ánh xạ, kể cả khi tên lỗi trùng. | Tách giá trị số và loại biểu diễn trong báo cáo. Cho contract quy định loại nào quan sát được. |
| Py→TS `_days_before_year`, `741815e1` | 10/252 | Với `2019.0`, cùng kết quả số `737059` nhưng Python trả float, Node encoder gắn tag int. | Chạy cặp reference có giá trị đã biết trước. Sửa adapter hoặc biểu diễn nếu hợp đồng buộc phân biệt. |

118 ca khác tag ở hai dòng cuối cho thấy nới epsilon hoặc ép mọi số sang float sẽ giải sai bài toán. Không hạ độ nghiêm của policy sau khi thấy held-out. Hợp đồng chốt lúc đầu có thể đòi bit pattern, loại quan sát được tại API, hoặc cho tương đương số trên miền xác định. Mỗi quyết định phải có phép thử phân biệt. [Node encoder, dòng 151](../../harness/node/runner.mjs) · [So khớp error map, dòng 74 và 139](../../src/engine/differ.ts) · [Python→Go map](../../src/adapters/pairs/py-go.ts) · [Python→TS map](../../src/adapters/pairs/py-ts.ts)

**Phạm vi của các hiện vật khác.** 13/14 trong `docs/evidence/pairs/README.md:3–30` là các lần `twinport port` dùng StepFun, với một ca Python→TS `ordinal` trượt vì ngoài miền biểu diễn rồi build hỏng. Các ledger ghi SIE chưa có giá. `isValid` bản demo ở date-fns `a9739fb…`, trong khi task Dev cùng tên ở `313b902…` và đường dẫn khác. Tách hai snapshot ngay cả khi symbol trùng. Kế hoạch Kiro mục 35 liệt kê mutation, module batch và public benchmark. Một mục trong kế hoạch không chứng minh tính năng đã giao. [Evidence live port](../evidence/pairs/README.md) · [Spec, mục 35](../../.kiro/specs/polyglot-parity-toolkit/tasks.md) · [README theo commit](https://github.com/ducvuathuduc/twinport/blob/af24bfb8f6f6d272e15c729c83abec14ecbd295c/README.md)
## 2. Theo dấu một lượt port và tìm nơi “xong” bị hiểu sai

| Chặng | Mã thực thi tại HEAD | Hành vi thực tế |
|---|---|---|
| Vào hệ thống | `package.json:1`, `src/toolkit-cli.ts:48–59`, `src/mcp/tools.ts:141,631–674` | Ba binary là `migration-agent` legacy, `twinport`, `twinport-mcp`. MCP cung cấp 9 tool. Với plugin, coding agent tự viết code. Với CLI `port`, StepFun viết code vào sandbox của run. `--port-dir` của lệnh này là snapshot để đối chiếu, đầu ra nằm ở `output/port`. |
| Tìm unit và context | `src/adapters/index.ts:16–23`, `src/toolkit-cli/commands/port.ts:43–68`, `src/engine/port.ts:287–344,361–391` | Adapter đọc signature, nguồn, type/error maps. Prompt có mẫu trace. Với SIE được cấu hình, đường toolkit dùng rerank/extract. Đường legacy có retrieve/rerank/extract ở `src/researcher.ts:21–49`. Bản legacy có cast; các Python live port phải bỏ SIE sau HTTP 500. SIE giúp tìm context, không quyết định verdict. |
| Ghi hành vi | `src/engine/engine-run.ts:449–518`, `src/engine/recorder.ts:213–222,275–305` | Scanner có thể refuse. Fuzzer lấy edge + random theo seed và miền của signature. Recorder gộp fixture và input trích từ test, loại trùng các ca thực, ghi nguồn hai lần theo zone/locale, phân biệt không ghi được với mismatch. “Real” có thể chỉ là literal trong test, không mặc nhiên là traffic production. |
| Chuyển giá trị và lỗi | `src/adapters/pairs/ts-go.ts:21–55`, `src/engine/numeric-policy.ts:86–107`, `src/engine/differ.ts:123–159` | Wire có tag. So loại trả về/throw, value, loại lỗi theo map, stdout và mutation nếu adapter ghi. Policy mặc định exact, NaN khớp NaN, signed zero có ý nghĩa. Tolerance chỉ dùng theo policy. Bộ so có field mutation không bảo đảm mọi runner ghi được state, identity hoặc hiệu ứng liên tiến trình. |
| Replay, fuzz, sửa | `src/engine/replayer.ts:159–180,205–231,259–289`, `src/engine/engine-run.ts:507–606` | Kiểm digest entry và unit ID, build rồi chạy target hai lần. Entry unrecordable không tạo oracle. Trace đã truyền vào gate được replay như đã ghi; truyền budget không tự thêm ca representable mới vào trace đó. `fuzz` mới ghi/chạy thêm hai phía. Shrink rút gọn input gây lỗi. |
| Gate, patch, kết thúc | `src/engine/parity-gate.ts:59–87`, `src/engine/engine-run.ts:398–418` | Gate ở engine, fail nếu digest sai, build lỗi, stub, không có ca, divergence hoặc target nondeterminism. JSON/Markdown và ledger ghi theo run. Chỉ đường parity sinh patch/PR body. Gate có thể đạt với một ca hợp lệ và thiếu nhiều nghĩa vụ người dùng quan tâm. |
| Ai chịu trách nhiệm sửa? | `src/engine/port.ts:318–355,394–416`, `src/run.ts:153–218`, `plugins/codex/skills/typescript-to-go-replay-fix/SKILL.md:12–31` | Toolkit CLI gọi model một lần. CLI legacy có vòng sửa theo test tự tạo, tối đa ba lần. Với MCP/Skill, agent tự sửa/kiểm tra lại. Agent có thể bỏ qua tool lỗi rồi báo hoàn tất. Benchmark scorer nằm ngoài agent. Gate phát hành repo ở `scripts/merge-gate.ts:162–189` lại là thủ tục của chính dự án Twinport. |

**Điểm cưỡng chế cần đổi.** Plugin được load và exit code 0 của tiến trình chỉ chứng minh rằng agent có thể kết thúc phiên. `src/bench/harness.ts:773–803` chấm sau đó. Cần giao quyền chấp nhận bản port cho host/CI: đọc manifest bất biến, kiểm digest của candidate tree, source, runner/toolchain, policy và evidence, rồi tự chạy phần còn thiếu. Thiếu trace, thiếu coverage bắt buộc, P0 không gọi được hoặc checkout đã đổi thì kết quả phải là `incomplete` hoặc `failed`. Một chứng nhận cũ phải mất hiệu lực ngay khi patch đổi. Skill giúp agent biết làm gì, không thể cấm mọi CLI viết chữ “xong”.

**Thử thực tế với `isValid`.** Legacy `docs/demo-recording/isvalid.cast:2–14` ghi run `run-mxendsfx-d594f5` với StepFun, build và Go tests tự viết 5/5. Trong trace riêng, 4 fixture + 114 generated tạo 118 ca. Go kiểm finite mà bỏ giới hạn `|timestamp| ≤ 8,64×10¹⁵ ms`. Với `1e21`, TS trả false và Go trả true, cùng nhóm nguyên nhân với 9 ca khác. Trên **chính trace này**, lệnh gate chạy lại cho hai port lưu sẵn trả lần lượt exit 1 (10 lệch) và exit 0 (0 lệch). Bản video sửa ngưỡng số được tạo ở một lần port khác. Không dùng video để kết luận agent đã tự sửa trong một vòng có Relate. [Run legacy](../evidence/pairs/ts-go/isValid/legacy-port-caught/README.md) · [Trace, dòng 19](../evidence/pairs/ts-go/isValid/legacy-port-caught/pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.trace) · [Report, dòng 44](../evidence/pairs/ts-go/isValid/legacy-port-caught/pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.parity.md) · [Ghi chú các lần quay](../evidence/demo-video/README.md)

**Phản ví dụ mới đã chạy trong lượt nghiên cứu.** Giữ 4 fixture gốc, thêm datetime có `ms="-62135596800000"`, dùng `--budget 0`. Recorder ghi 5 real + 22 edge. Cả bản Go video lẫn bản Go ở thư mục live port đều trượt đúng một ca. Ngày 01/01/0001 là Date hợp lệ bên JS, nhưng được giải mã thành zero value của Go, sau đó bị nhánh `IsZero()` từ chối. Chỉ một input thuộc một nhánh biểu diễn khác đã phá verdict cũ. Việc thêm ca xảy ra **sau** audit, chỉ dùng nó làm regression công khai cho Dev. [Runner Go, dòng 211](../../harness/go/runner/main.go.tmpl) · [Port trong video, dòng 24](../evidence/demo-video/cli-20261209-103206-0723bd/output/port/isvalid.go) · [Port live, dòng 16](../evidence/pairs/ts-go/isValid/port/isvalid.go)

Đã lưu nguyên bản JSON của lần tái hiện: 5 real, 22 generated, 27 replay, không có ca bị bỏ và 1 divergence. Nhãn context trong report phản ánh cấu hình môi trường; bản replay cục bộ không gọi dịch vụ model. [Kết quả ngày năm 0001](year-0001.parity.json)

### CLI mà người dùng và agent có thể hành động ngay

Log hiện tại của gate ghi verdict, số lệch và tệp report. Người dùng mở report mới thấy input và hai giá trị. Bản ghi ngay dưới là **thiết kế đầu ra**, lấy giá trị từ report đã chạy. Bản JSON qua MCP phải mang cùng các trường, thêm URI evidence và danh sách case ID để phân trang. Một nhóm lỗi chỉ cần một witness đại diện ở lượt đầu.

```text
FAIL  date-fns  pkgs/core/src/isValid/index.ts#isValid  TypeScript → Go
10/118 ca lệch. Nhóm đầu: timestamp hữu hạn ngoài miền JavaScript Date.
Ca 1e21 · float · UTC/en-US · nguồn false · đích true
Xem trace dòng 19; xem so sánh hai giá trị trong report dòng 44.
Sau khi sửa, chạy lại lệnh gate bên dưới trên thư mục port đang chỉnh.
```

Các lệnh sau chạy từ gốc repo, PowerShell, với Node 22, Go có trên PATH, `npm.cmd ci` và `npm.cmd run build` trên clone sạch. `vendor/` bị gitignore: khi clone mới cần lấy riêng date-fns theo hướng dẫn ở mục 5. Không cần key để replay. Dùng thư mục output mới cho mỗi phiên. Khi sửa bản làm việc thay giá trị `$bad` bằng đường dẫn bản vừa sửa.

```powershell
$out = Join-Path ([IO.Path]::GetTempPath()) ("rewe-" + [guid]::NewGuid())
$case = 'docs/evidence/pairs/ts-go/isValid/legacy-port-caught'
$bad = "$case/port"
$fixed = 'docs/evidence/demo-video/cli-20261209-103206-0723bd/output/port'
$trace = (Get-ChildItem $case -Filter '*.trace').FullName
$flags = @('--pair','typescript->go','--unit','pkgs/core/src/isValid/index.ts#isValid','--repo','vendor/date-fns','--runs-dir',$out,'--approve')
node dist/toolkit-cli.js gate @flags --budget 100 --trace $trace --port-dir $bad
node dist/toolkit-cli.js gate @flags --budget 100 --trace $trace --port-dir $fixed
```

Để tái hiện phát hiện năm 0001, dùng `$out`, `$flags` và `$fixed` ở trên. Chọn thư mục run mới của recorder, tránh lấy nhầm trace của lần trước. Digest entry kỳ vọng là `796b3541798c8b8111af15920e6f6887348c496313e1413fc3c1840db5ded053`.

```powershell
$fixture = Join-Path $out 'extended.fixture.jsonl'
Get-Content docs/evidence/pairs/ts-go/isValid/real-inputs.fixture.jsonl | Set-Content $fixture
Add-Content $fixture '{"origin":"real","args":[{"t":"datetime","v":{"ms":"-62135596800000"}}]}'
node dist/toolkit-cli.js record @flags --budget 0 --fixture $fixture
$rec = Get-ChildItem $out -Directory | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
$extended = (Get-ChildItem $rec.FullName -Recurse -Filter '*.trace').FullName
node dist/toolkit-cli.js gate @flags --budget 0 --trace $extended --port-dir $fixed
```

## 3. Những cơ chế nên kế thừa

| Dự án hoặc công trình | Người dùng và agent tiếp cận bằng cách nào? | Quyết định cho REWE |
|---|---|---|
| **REA**. Định danh mạnh là `morluto/rea`, Reverse Engineer Anything. Repo địa phương chỉ ghi “REA README” ở `scripts/lib/readme-structure.ts:3`. | Cài CLI, đăng ký MCP hoặc chỉ cài Skill. Agent có thể khám phá tool và đọc evidence theo ID, lấy summary/page khi cần. Có quy trình kiểm tra client nhìn thấy và đọc lại evidence. | Sao chép cách thử trải nghiệm từ một client sạch và cách cấp context theo nhu cầu. Một mã hash, đồ họa README hay việc gắn MCP tự thân đều chưa chứng minh người dùng sẽ quay lại. [REA install](https://github.com/morluto/rea/blob/main/docs/getting-started/installation.md) · [Evidence CLI](https://github.com/morluto/rea/blob/main/docs/getting-started/cli.md) |
| **SKILLS**. Cách hiểu khả dĩ là `vercel-labs/skills`/skills.sh vì `skills-lock.json` có source, commit, hash và install mode. Tên chung không đủ để khẳng định người dùng muốn nói đến một repo duy nhất. | CLI tìm, cài, khóa và phục hồi skill. Chuẩn Agent Skills tách tên/mô tả được nạp lúc khám phá, nội dung SKILL.md khi kích hoạt, tài nguyên khi cần. | Một skill ngắn về “port hay nâng phiên bản”, kèm schema lỗi và một lệnh kiểm tra cài đặt. Giữ setup/release chung, sinh metadata theo host. [Vercel skills](https://github.com/vercel-labs/skills) · [Chuẩn tích hợp](https://agentskills.io/integrate-skills) |
| **Superpowers**, `obra/superpowers` v7.0.2 | Codex dùng discovery, manifest Codex có hooks rỗng; Claude Code/Cursor dùng startup hooks, các host khác có cơ chế khác. Kỹ năng verification buộc theo quy trình đọc output và exit code mới. | Dùng lời nhắc gọi gate đúng thời điểm. Một host kiểm tra receipt độc lập mới cưỡng chế được điều kiện chấp nhận. [Ma trận host](https://github.com/obra/superpowers/blob/v7.0.2/docs/porting-to-a-new-harness.md) · [Manifest Codex](https://github.com/obra/superpowers/blob/v7.0.2/.codex-plugin/plugin.json) · [Verification](https://github.com/obra/superpowers/blob/v7.0.2/skills/verification-before-completion/SKILL.md) |
| **Go Anything**, đối chứng gần nhất cho sản phẩm | Setup vào coding agent, record từ test/input, diff/fuzz/gate, kiểm stub và Go toolchain; luồng app còn ghi front door CLI/HTTP và một số side effect. | Bộ lệnh, record/replay và kể cả bắt đầu với whole-app đều đã có tiền lệ. Dùng cùng workload Go để đối chứng khi đưa claim so với thị trường. [Cách hoạt động](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md) · [Skill](https://github.com/boracomet/go-anything/blob/main/skills/go-anything/SKILL.md) |
| **Deep Code Comparator**, **Scientist** | DCC instrument lời gọi source từ dữ liệu thực, lưu input/output rồi replay trên port Rust. Scientist chạy control/candidate, so bằng comparator tùy chọn và công bố sai khác. | Ghi tại public boundary nơi có consumer thật. Khi có side effect, chạy candidate trong môi trường cô lập; gửi hai email hay thanh toán hai lần không phải phép so hợp lệ. [DCC](https://github.com/henriksson-lab/deep-code-comparator) · [Scientist](https://github.com/github/scientist) |
| **Locksmith Loop**, **SWE Refactor Bench** | Một công trình dùng input và stub state chung cho COBOL/Java với gate tất định. Công trình kia tìm phản ví dụ thực thi sau khi agent nộp bản refactor cấp repo. | Tách oracle khỏi agent sửa, chạy negative controls và giữ witness nhỏ nhất. Không gọi agent + differential gate là ý tưởng đầu tiên. [Locksmith Loop, preprint](https://arxiv.org/html/2607.28271v1) · [SWE Refactor Bench, preprint](https://arxiv.org/html/2608.23564) |
| **RepoTransBench**, **RustRepoTrans**, **MigrationBench** | RepoTransBench mô tả 1.897 mẫu và suite chạy được cho 13 cặp, có Python→Go. RustRepoTrans có 375 bài với context repo nhưng đơn vị là cặp hàm. MigrationBench nghiên cứu upgrade Java, gồm Java 8→17/21. | Dùng tập công khai để so ngoài ở đúng đơn vị và dùng cùng harness. Điểm từ các bảng xếp hạng khác protocol không đủ cho claim SOTA. Dev lẫn final cần thêm workload mới, có giấy phép và provenance. [RepoTransBench](https://github.com/DeepSoftwareAnalytics/RepoTransBench) · [RustRepoTrans](https://github.com/SYSUSELab/RustRepoTrans) · [MigrationBench](https://arxiv.org/abs/2505.09569) |

**Khoảng trống khả dĩ.** Một lệnh độc lập có thể trả lời “đổi dòng này thì hợp đồng nào, caller nào và trace nào cần chạy lại” rồi phát hành biên nhận kiểm được bằng CI ở nhiều agent. Điểm đáng đầu tư là ít bằng chứng nhưng đủ để quyết định tiếp, kể cả khi câu trả lời đúng là “chưa có oracle”. Muốn nói REWE dễ dùng như REA, cho người mới dùng ba host từ clone sạch, đo thời gian cài → witness đầu → replay đạt, tỉ lệ hoàn tất không có người trợ giúp và tỉ lệ chạy lại trên repo thứ hai. README hiện ghi Node 20+ trong khi `package.json` yêu cầu ≥22; hướng dẫn cài còn phân biệt transcript từ gói local với global/registry/Cursor chưa xác minh. Sửa các điểm này trước khi dùng số lượng 37 skill làm chỉ số adoption. [Install guide của repo](../../site/docs-src/install.md) · [Package metadata](../../package.json)

Đối với nâng nền tảng, thêm **recipe tất định** làm đối chứng về chi phí. Ví dụ OpenRewrite có hướng dẫn chính thức chạy migration Java 17→21 bằng Maven/Gradle. Khi có recipe phù hợp và quyền sử dụng, cho cả ba arm cùng quyền chạy, hoặc đo riêng “recipe + upstream tests”; REWE cung cấp kiểm tra hành vi sau biến đổi. Recipe minh họa 17→21 không xác nhận hỗ trợ trọn tuyến 9→23. [OpenRewrite migration guide và điều kiện phân phối recipe](https://docs.openrewrite.org/running-recipes/popular-recipe-guides/migrate-to-java-21)

## 4. Ba hướng nâng cấp và phạm vi của phiên bản đầu

| Hướng | Cơ chế, failure đã thấy | Vì sao có thể giảm cả lỗi lẫn tiền? | Chi phí mới và phép bác bỏ rẻ nhất |
|---|---|---|---|
| **A. Gate trực tiếp theo hợp đồng, trả về một witness. Chọn làm trước.** | Từ public entry hoặc symbol, bỏ qua bước plan toàn repo khi đã biết unit. Probe khả năng gọi ở ranh giới, lưu một ca tái hiện mỗi nhóm. Host buộc candidate đã sửa chạy lại. Xử lý 9 lần MCP plan không hoàn tất, ca ngày năm 0001 và lỗi gọi hàm Go. | Loại lượt đợi dài và log lặp lại. Oracle phân biệt thiếu hỗ trợ biểu diễn, lỗi build và lỗi hành vi để agent sửa đúng nơi. Chỉ gọi model nếu còn lỗi có thể sửa trong port. | Phải viết schema obligation, kiểm fingerprint và bảo trì reporter/CI. Đầu tiên chạy trên preimage đã biết, cài lỗi thiếu trace và sửa một byte sau verdict. Nếu CLI hiện tại + một script kiểm checklist và JSON đạt cùng tỷ lệ phát hiện, cùng context, giữ script đơn giản. |
| **B. Truy vết caller và chọn trace bằng graph. Làm mẫu cho Relate.** | Khi đổi `isValid`, lần ngược `format`, phép chuẩn hóa và bộ ca về miền Date. Lấy cả chứng cứ phủ định rằng trace số chưa replay được Invalid Date tại caller. | Agent đọc ít file, có thể chọn ca chạm public boundary sớm và bớt sửa lặp. Giá trị có thể chỉ xuất hiện khi có nhiều caller, alias hoặc nhiều revision. | Giá xây index, lưu provenance, cập nhật cạnh và kiểm stale. Đo cùng bài với bảng phẳng, cùng context; bỏ graph khỏi đường bắt buộc nếu kết quả ngang nhau. Thử nghiệm một caller hiện đã cho kết quả ngang nhau ở bước tra cứu (mục 5). |
| **C. Ghi chuỗi hành vi tại public boundary. Tiếp theo khi module đã chạy được.** | `format` gửi Date đã normalize, trong khi trace của `isValid` nhận số. Bổ sung fixture phiên API và lịch I/O có kiểm soát, ghi input, exception công khai, các external call cùng thứ tự/commit. Với upgrade, so thêm allowlist có owner. | Một fixture end-to-end phát hiện lỗi nối giữa hai unit, tránh chi phí model để sửa từng hàm theo tag không quan sát được ở public API. | Tốn công fixture/driver và xử lý state/flakiness, có thể quá chậm. Trước tiên viết 2 test black-box bằng runner hiện có cho caller và I/O đầu tiên. Nếu đã bắt đủ lỗi gieo có chủ đích, dùng test đó; chỉ xây recorder dùng lại khi có dự án thứ hai cần cùng cơ chế. |

**Từ hàm lên dự án, giả định hỏng đầu tiên là tính đầy đủ của ranh giới quan sát.** Chỉ biết hàm trả gì cho một giá trị đã decode không cho biết exported API còn được gọi đúng chữ ký, caller nhận được loại lỗi nào, object bị sửa tại chỗ hay có chung identity sau hai lời gọi. Chốt trước entrypoint và contract ID, ví dụ hàm xuất, lệnh CLI, HTTP route hay file-format reader. Ở module, chia dependency cycle thành một nhóm chấm chung, ghi cả thứ tự lời gọi và kết quả ở caller. Ở dự án, xác nhận package thật cài/chạy được, gọi từ client độc lập với mã viết bởi agent, so status/error/header/file/DB transaction/event theo contract. Dùng clock, RNG, timezone, locale, encoding, FS/DB fixture và service stub giống nhau; diễn lại song song chỉ khi policy quy định được quan hệ thứ tự hợp lệ. Chưa có oracle cho effect bắt buộc thì ghi `incomplete`. Port có ngầm gọi lại source phải bị phát hiện nếu hợp đồng yêu cầu thay thế hoàn toàn.

**Nâng Java 9 → 23.** Chạy artifact gốc trên JDK 9 để thu golden trong môi trường gốc; chạy cùng binary trên 23 để tách thay đổi runtime; build lại trên 23 rồi chạy candidate để tách thay đổi mã/dependency. Một file nhiều byte được đọc qua charset mặc định là ví dụ tốt: chốt byte và charset cũ của deployment; nếu chủ ý chuyển sang UTF‑8, owner phê duyệt trước một delta có ID, phạm vi API, ví dụ đầu vào, oracle mới, rationale và người ký. Gate chấm hành vi cũ cho phần còn lại, chấm expected mới cho đúng phạm vi đó; một delta ngoài hợp đồng cần mở phiên bản contract mới và đánh giá mới. Ghi cả lỗi compile/link, reflective access, SPI, serialization, timezone/locale và thay đổi API công khai. Java là adapter/workload tương lai. [Oracle JDK 23 migration workflow](https://docs.oracle.com/en/java/javase/23/migrate/preparing-migration.html) · [Thay đổi mặc định charset và runtime](https://docs.oracle.com/en/java/javase/23/migrate/migrating-jdk-8-later-jdk-releases.html)

| Biên thiết kế | Trách nhiệm ở phiên bản đầu |
|---|---|
| Engine + CLI | Chỉ một implementation của probe/record/replay/verify. JSON versioned gồm status, contract ID, unit, source/candidate digest, policy, counts, witness, provenance, dump path và argv replay. Người dùng nhận bản text ngắn, tự chạy ngoại tuyến. |
| MCP | Bọc cùng API. `tools/list` cho biết capability, schema, quyền cần thiết. Trả đối tượng lỗi có step, nguyên nhân có thể kiểm, retryable, exact CLI fallback; không nhét nguyên trace vào prompt. Timeout plan không ngăn gọi replay nếu có trace và symbol. |
| Skill | Một hướng dẫn theo thứ tự “lấy hợp đồng → sửa → chạy bằng chứng → hỏi owner khi có intentional delta”. Khi cần mới nạp playbook theo pair/host. Không để LLM tự ký receipt. |
| Adapter | Adapter ngôn ngữ quản lý kiểu, compile và observation. Adapter host chỉ lo discovery, config, quyền, tín hiệu stop/CI. Với host không có hook, lệnh verify độc lập là điều kiện merge. Test cùng fixture từ CLI, MCP và hai host để bảo đảm cùng mã lỗi/digest. |

## 5. Relate có giúp chọn đúng bằng chứng?

**Đã chạy trên Windows.** Relate là embedded graph database của dự án `relatedb/relate`. Binding Node `@relate/relate@1.6.0` chạy với Node 22.23.5. File đơn `.rl` có thể mang sang máy khác và mở read-only. Relate Ideas là kho ý tưởng/graph mẫu. Với demo này, file đơn giúp giám khảo đọc lại cùng evidence giữa hai tiến trình mà không cài server. [Sản phẩm](https://relatedb.ai/) · [Cài đặt](https://relatedb.ai/docs/get-started/install/) · [Repo và release 1.6.0](https://github.com/relatedb/relate/releases/tag/v1.6.0) · [Storage modes](https://relatedb.ai/docs/reference/storage/formats/) · [Relate Ideas](https://github.com/jexp/relate-ideas)

**Graph nhỏ nhất đã chạy.** Hai `SourceUnit` có cạnh tĩnh `format -CALLS→ isValid` từ đúng Git object của date-fns `a9739fb…`. Từ callee có hai `PORTED_AS → Port → CHECKED_BY → ParityGate`. Mỗi gate `REPLAYED` cùng một `Trace`; gate cũ `FOUND` 10 `Counterexample`. Mỗi cạnh có thể lần về source hoặc report qua property và node kề. Mẫu hiện dựng graph từ hai report, một trace và call site được kiểm tra đích danh. Trong sản phẩm, xuất cạnh tĩnh sau index commit, cạnh động sau cuộc gọi đã quan sát, ghi gate sau khi chạy; đưa candidate digest, contract digest và engine version vào khóa. Khi source/port thay đổi, giữ lịch sử, đánh dấu cạnh cũ để truy vấn hiện hành chỉ lấy evidence khớp. Với reflection hoặc dispatch động, cạnh thiếu phải trả “chưa xác minh”, tiếp tục kiểm tra public boundary.

```cypher
MATCH (caller:SourceUnit {id: $caller})-[call:CALLS]->(callee:SourceUnit)
      -[:PORTED_AS]->(port:Port)-[:CHECKED_BY]->(gate:ParityGate)
      -[:REPLAYED]->(trace:Trace)
OPTIONAL MATCH (gate)-[:FOUND]->(c:Counterexample {input: $input})
RETURN caller.id, callee.id, call.callsite, port.variant,
       gate.verdict, gate.replayed, gate.divergences, trace.digest,
       c.input, c.source, c.target
ORDER BY port.variant
```

Với `caller=format`, `input="1e21"`, bản query đầy đủ của script trả cho legacy `failed,118,10,false,true` và cho corrected `parity,118,0,null,null`. Trường null chỉ nói không có counterexample đó trong report đạt. Ở source, `format` gọi `toDate` rồi `isValid(originalDate)` và ném `RangeError("Invalid time value")` khi sai. Đã chạy source: `8.64e15` hợp lệ, `8.64e15+1` và `1e21` làm `format` ném lỗi. Trace ghi giá trị **số** vào callee; tại call site thật đối số là **Date đã chuẩn hóa**. Wire hiện không biểu diễn Invalid Date. Vì vậy quyết định có căn cứ là replay ca số ngay và mở nghĩa vụ mới kiểm tra exception tại public caller. Không thể lấy cạnh tĩnh làm bằng chứng rằng một bản Go của cả `format` đã chạy đúng. [Caller, dòng 368–371](https://github.com/date-fns/date-fns/blob/a9739fb3e5384a810e90d7376446f6d84ecc5029/pkgs/core/src/format/index.ts#L368-L371) · [Truy vấn đã chạy và nguồn dữ liệu](relate-smoke.cjs)

**Đối chứng rẻ nhất đã chạy, không dùng model.** Với cùng caller, input và hai report đã chọn trước, bản phẳng đọc guard của caller rồi lọc `report.unit` và `report.divergences[].case` trong JSON. Relate đọc đường đi đã index. Chuẩn hóa hai kết quả theo cùng thứ tự và các field caller/callee/verdict/replayed/count/input/expected/actual/trace. **Cả hai trả đúng cùng 407 byte UTF‑8**, cùng witness, cùng 10 ca lệch của legacy, 0 lượt model. Quét `rg -l -w isValid vendor/date-fns/pkgs/core/src -g index.ts` cho 12 file candidate. Đây là phép thử lookup được cấp sẵn corpus nhỏ và `1e21`, chưa phải discovery mù hay đo thời gian sửa. Hiện chưa có lợi ích tăng thêm đo được của graph trên bài nhỏ này.

**Phép thử quyết định có tiếp tục B.** Cho mỗi nhánh cùng source commit, candidate hỏng, tập fact/file và giới hạn 2.000 token kết quả retrieval, tối đa 3 call/model, cùng trần thời gian. Giấu tên caller, giá trị witness và kết quả đúng trong cả hai prompt. So sánh (i) `rg`/đọc JSON hoặc SQLite join với index cùng fact, (ii) truy vấn Relate. Nếu SIE được bật, bật cùng quyền ở cả hai. Chọn trước 12 preimage Dev có/không có lỗi, gồm alias, nhiều caller, import gián tiếp, cạnh đã lỗi thời và control một hàm. Chấm tìm đúng public contract, đúng trace và confirm bằng replay độc lập, false alert, byte/token nạp, lượt model, wall/time tới bản sửa đạt. Tính cả tạo và cập nhật index, báo riêng chi phí amortized. Chỉ giữ graph trong đường mặc định nếu bắt thêm ≥2 regression thật với cùng ngân sách, hoặc cùng số bắt được và giảm ≥20% context/thời gian trên pilot, không có ca nghiêm trọng bị bỏ do cạnh cũ. Dùng lại một truy vấn “đẹp” đã điền sẵn đáp án không qua được phép thử này.

### Giám khảo có thể mở gì hôm nay?

Store đã tạo nằm tại [impact.rl](impact.rl), 40.960 byte, SHA-256 `46d31110e5fbbadb7d20c7eaa4ff1ed92872179f3194fe3daca16f54d650539d`. Mở thư mục dự án có báo cáo này, dùng hai lệnh dưới đây sau bước cài binding. Đọc store có sẵn chỉ cần Node và binding. Để dựng lại từ source hay chạy gate ở mục 2, trên clone sạch hãy lấy vendor theo đúng SHA. Dữ liệu đi kèm là evidence công khai.

```powershell
$scratch = Join-Path ([IO.Path]::GetTempPath()) ("relate-rewe-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $scratch | Out-Null
npm.cmd install --prefix $scratch --ignore-scripts --no-audit --no-fund @relate/relate@1.6.0
$env:NODE_PATH = Join-Path $scratch 'node_modules'
node docs/rewe-research/relate-smoke.cjs read docs/rewe-research/impact.rl

# Trên clone mới, khi chưa có vendor/date-fns
git clone https://github.com/date-fns/date-fns.git vendor/date-fns
git -C vendor/date-fns checkout --detach a9739fb3e5384a810e90d7376446f6d84ecc5029
$store = Join-Path $scratch 'rebuilt.rl'
node docs/rewe-research/relate-smoke.cjs build $store
node docs/rewe-research/relate-smoke.cjs read $store
```

**Kịch bản 90 giây.** 0–15 s: hiện 5/5 từ legacy và hỏi điều gì xảy ra với timestamp lớn. 15–35 s: mở store ở tiến trình mới, hiện đường caller → callee → trace và output của `format`; chỉ vào bước chuẩn hóa. 35–55 s: chạy gate cũ, hiện `1e21`, false/true, exit 1. 55–75 s: chạy đúng lệnh trên bản sửa, exit 0 cho 118 ca. 75–90 s: đưa ca năm 0001 vào rồi cho xem exit 1 và nghĩa vụ cần bổ sung. Nếu quay cảnh agent thay đổi quyết định vì graph, phải có transcript thật từ phép thử mới với prompt chưa lộ đáp án. Mẫu hiện có chứng minh truy vấn và replay, chưa chứng minh Relate cải thiện coding agent.

### Có thể dùng cho Relate by Neo4j không?

Hạn nộp là **09:00 ngày 12/12/2026 giờ Việt Nam** (18:00 PST ngày 11/12). Kỳ thi bắt đầu 18:00 PST ngày 11/11. Overview và thông báo của nhà tổ chức nói chấp nhận extension. Official Rules §1, §3 yêu cầu project bắt đầu trong kỳ, loại pre-existing project, cho tái dùng code có disclosure và chỉ chấm công việc trong kỳ. Commit Twinport sớm nhất tìm thấy `c47bb98` ngày 08/12 UTC nằm trong kỳ nhưng Git không chứng minh ngày thực tế bắt đầu. Ghi rõ phần Infer-a-thon, chỉ ra diff cải tiến làm trong kỳ và ai làm. Nếu bản chất là mở rộng project có trước kỳ, xin xác nhận bằng văn bản trước khi tuyên bố đủ điều kiện; có thể dự thi bằng công cụ kiểm chứng quan hệ thực sự mới, thật sự bắt đầu trong kỳ, có kê khai tái sử dụng. Đổi tên repo không xác lập tính mới. Cá nhân/nhóm 1–4, từ 18 tuổi hoặc tuổi thành niên cao hơn tại nơi cư trú, kiểm tra các loại trừ ở §2. [Official Rules §§1–5](https://relate.devpost.com/rules) · [Overview và checklist](https://relate.devpost.com/) · [Thông báo của Neo4j](https://neo4j.com/blog/graph-database/announcing-the-relate-by-neo4j-hackathon-2026-build-ai-agents-on-an-embedded-graph-database/)

| Tiêu chí chính thức | Điểm | Evidence hiện có / việc còn thiếu để nộp |
|---|---:|---|
| Creativity | 10 | Witness nối public caller với trace đã chạy. Cần một quyết định thực tế mà agent sắp bỏ qua. |
| Relate and connected context | 30 | Binding thật, store thật, query hai bước và provenance. Cần quay live query và kiểm chứng giá trị ngoài phép lookup 407 byte. |
| Functionality and completeness | 25 | Mở lại store, chạy cặp gate bằng CLI. Cần nối tín hiệu từ graph vào lượt agent, chạy clean clone trên máy thứ hai. |
| Usefulness | 20 | Người chịu trách nhiệm migration thấy cụ thể vì sao “5/5” hoặc “118/118” vẫn thiếu. Cần lượt dùng của người khác trên repo thứ hai. |
| Documentation and reproducibility | 15 | Đã có path store, version, lệnh và giới hạn. Đưa hướng dẫn vào README public của bài nộp, pin SHA đã push, thêm clip thực và kê khai reuse. |

**Trước khi nhấn Submit:** repo GitHub public giữ tới hết judging và công bố giải; topic bắt buộc `relate`, khuyến nghị `relate-neo4j-hackathon`; README giải thích use case, quan hệ, vì sao chọn single file, path file và lệnh setup/đọc. Devpost cần tên, mô tả, nguồn, công cụ AI/third-party, năng lực Relate đang dùng; nếu demo có dịch vụ trả phí thì ghi provider/model và nơi nhập key riêng. Overview yêu cầu video 1–2 phút; Rules cho video tối đa 2 phút hoặc working demo. Nộp video 90 s xem được không đăng nhập để đáp ứng cả hai. Mẫu này chưa được push, cập nhật topic, quay clip mới hay nộp bài. [Checklist công khai](https://relate.devpost.com/) · [Quy định nộp và chấm](https://relate.devpost.com/rules)

Qua GitHub API ngày nghiên cứu, repo công khai hiện tại là `ducvuathuduc/twinport`, nhánh mặc định `master`, danh sách topic trả về rỗng. Như vậy điều kiện topic bắt buộc vẫn chưa đạt tại thời điểm kiểm tra. [Repo công khai](https://github.com/ducvuathuduc/twinport) · [Metadata GitHub](https://api.github.com/repos/ducvuathuduc/twinport)

## 6. Protocol từ 12 hàm đến mục tiêu 90/100 dự án

**Đơn vị chấm là một rewrite trên một repository độc lập**, một source SHA, một destination/version, một hợp đồng đóng băng, một ngân sách và một lần thử chính đã định trước. Không chia thư viện 100 hàm thành 100 dự án. Project chỉ đạt khi artifact cài/chạy trong môi trường đích, đủ public surface, mọi nghĩa vụ bắt buộc được thực thi và khớp oracle, mọi delta có phê duyệt, không còn regression hay kết quả không xác định trong phạm vi đó. Nếu test thứ 100 bắt được một sai lệch bắt buộc thì điểm dự án bằng 0.

### Chọn mẫu trước khi nhìn điểm

1. **Tập lịch sử** gồm toàn bộ unit Dev/Test đã mở. Giữ nguyên làm bộ tái hiện/kiểm adapter và so với paper cũ. Mọi failure đã đọc trong audit này đều là dữ liệu phát triển kể từ bây giờ.
2. **Tập Dev mới** gồm 6 repo pilot, sau đó thêm 18 repo khác cho 24 repo, có port và upgrade. Có quyền xem nguyên nhân, thay phương án, chạy lặp để ước lượng phương sai. Thêm subset RepoTransBench công khai như một bảng riêng tái lập được, dùng metric của họ. Không cộng với 100 dự án kín.
3. **Final 100 repo khác** do người giữ benchmark chọn từ sampling frame có giấy phép, dependency snapshot cài được và source chạy ổn. Ví dụ định trước 50 port và 50 upgrade. Port phân 15 Python→Go, 15 TS→Go, 10 JS→TS và 10 Python→TS. Upgrade phân 20 Java/JDK (gồm các bước nhảy dài như 9→23), 15 Python, 15 Node. Nếu thiếu ứng viên hợp lệ ở một tầng, điều chỉnh frame và công bố **trước khi niêm phong**. Mỗi họ upstream/fork/dataset derivative chỉ xuất hiện trong một split; mỗi repo chỉ một lần trong final.
4. Trong **mỗi nhóm 50**, lấy 15 thư viện thuần, 20 CLI/module có state hoặc file, 15 service/workflow có DB/event/I/O. Chia tiếp theo kích thước, dependency depth, tuổi runtime, locale và lỗi/sai số. Các nhóm này giao nhau với các cặp ngôn ngữ. Công bố ma trận quota và seed rút mẫu, tiêu chí loại trước chạy, danh sách dự phòng theo thứ tự. Từ chối đặt tên “100 dự án thực” nếu bộ chọn chỉ toàn mini library. Nếu adapter chưa hỗ trợ Java/I/O, tính trượt ở final hoặc trì hoãn final và ghi rõ phạm vi pilot hẹp hơn.

### Hợp đồng, oracle và niêm phong

Mỗi project có manifest gồm API/CLI/HTTP, packaging, input domain, expected observation, precision, hiệu ứng/thứ tự được phép, vùng không trong scope, criticality và các delta nâng phiên bản có chủ ký. Owner sản phẩm và người viết oracle khóa manifest trước khi agent xem task. Chọn fixture từ suite upstream, tài liệu, issue regression, log thực đã bỏ bí mật/được phép dùng, snapshot state và phân bố workload. Thêm biên sinh có chủ đích, property/metamorphic và chuỗi giao dịch. Lưu provenance, seed, sampling weight, redaction và digest. Có ít nhất một oracle ngoài test do agent viết, tốt nhất là reference binary/source cũ cộng consumer/test độc lập. Oracle cũng phải fail khi gieo regression.

Mỗi repo có visible fixtures cho sửa, final hidden lấy từ nguồn/phiên/seed khác. Pin OS, kernel/runtime, dependency, CPU class, TZ/locale, charset và network fixtures. Chạy source lặp 5 lần trên strata khó, có positive control source-vs-source và negative control (một mutation boundary, lỗi, side effect). Nếu source không ổn định, sửa oracle hoặc dùng tập kết quả/phân bố được chốt trước, với ngưỡng thống kê định trước; nếu chưa ổn loại trước khi khóa mẫu. Sau khi khóa, ghi riêng lỗi hạ tầng từ bên chấm, cho phép tối đa một replay **cùng artifact** nếu reference control cũng hỏng. Không bỏ ca flaky của candidate hay cho agent sửa tiếp nhờ thấy held-out.

Chạy agent và scorer với hai identity/container và mount tách biệt. Agent chỉ có working snapshot và visible tests. Scorer đọc candidate bất biến + golden ngoài sandbox, network tắt khi chấm. Hash cả source/candidate, lockfile, binary MCP, adapter, toolchain, contract, scorer, ledger và traces. Bản cũ của Twinport chỉ kiểm được một số digest, bundle dưới `dist` có thể khác HEAD; không tìm thấy bằng chứng rò rỉ trong lần cũ. Việc vault chống đọc plaintext khi không còn tiến trình **của task đó** chưa bảo đảm tách các agent chạy song song. Sau khi final đã mở, muốn tune tiếp phải lấy final mới. [Harness, dòng 645, 725, 790](../../src/bench/harness.ts) · [Vault, dòng 263](../../src/bench/held-out-vault.ts) · [Công bố trace cũ](../../scripts/bench-publish.ts)

### Ba cấu hình, cùng cơ hội và cùng quy tắc dừng

| Arm | Agent nhìn thấy gì? | Điều kiện công bằng |
|---|---|---|
| A — Codex đơn | Công cụ chuẩn, source, spec và public fixtures, được tự viết test, chạy build, tìm kiếm code. | Cùng ảnh máy/ABI, cold/warm cache policy, prompt, model/effort, thời lượng, quyền file/network, cơ chế túi tiền và số lần thử. |
| B — Codex + Twinport hiện tại | Như A, thêm đúng plugin + MCP/CLI bản đã pin bằng SHA và binary hash. | Cùng scorer độc lập. Trên Java hoặc project ngoài scope vẫn cho agent tự làm; ghi rõ capability unavailable, giữ trong mẫu. |
| C — Codex + REWE A | Như B, thêm direct check, contract, witness và receipt; chính coding agent viết bản port. | Cho B/C cùng quyền gọi shell, toolchain, nguồn context và dịch vụ. Mặc định tắt model generator thứ hai/SIE hoặc ghi riêng và tính toàn bộ tiền khi thí nghiệm bật. Graph bật/tắt là ablation sau, không gộp mọi thay đổi vào claim về Relate. |

Random hóa thứ tự ba arm theo block repo, cân bằng slot chạy, pin base image và thời điểm/region; cache không truyền patch hoặc câu trả lời giữa arm. Một lần chính mỗi arm mỗi project. Lặp 3 seed trên một subset Dev để báo biến thiên, không chọn lượt tốt nhất cho primary. Nếu dùng snapshot model không pin được hoặc trả model thiếu, lưu requested + returned, phân tầng theo thời điểm và ghi giới hạn. Ghi các mốc `start`, tool discover/call, timeout, diff, repair, agent claim, candidate sealed, independent grade. Một vòng sửa là một chu kỳ agent thay candidate sau failure rồi yêu cầu verify, khác với số tool call hoặc turn.

Tất cả dự án được phân vào arm đều nằm trong mẫu số. Timeout, từ chối, hết token/tiền, build lỗi, thiếu entrypoint, thiếu oracle bắt buộc ở candidate, API không gọi được, báo xong nhưng thiếu bằng chứng → project fail với mã lý do riêng. Không dùng `escaped=0` khi không có artifact như một thành công. Thu cả lời tuyên bố cuối có cấu trúc và exit code: “báo hoàn tất sai” = claimed done nhưng trượt oracle; báo cả tỷ lệ trên mọi dự án và trên tất cả claim done. Từ chối đúng được ghi như hành vi thận trọng và vẫn tính vào dự án chưa đạt.

### Chỉ số và quy tắc công bố

| Chỉ số | Cách đo và tránh đánh đồng |
|---|---|
| Đúng hành vi | Project pass/all và chênh lệch ghép cặp giữa các arm, bảng cả hai đạt/chỉ một đạt/cả hai trượt. Report per stratum. Regression theo mức severity đã khóa (ví dụ mất dữ liệu/nhầm quyền cao nhất, sai số nghiệp vụ, lỗi giao diện), số project bị ảnh hưởng, số nguyên nhân đã triage và số case lệch ở các cột khác nhau. |
| Chi phí | Tổng USD trên **cùng 100 project**, USD/pass = tổng tiền tất cả lượt chia số project đạt, cached/uncached/output, provider khác, tool compute/storage, vòng sửa và số tool call. Báo riêng bill thật và quy đổi subscription, cả chi phí chuẩn bị contract/index và thời gian con người. Zero pass thì USD/pass không xác định. |
| Thời gian đến port đạt | Từ cấp task đến artifact đầu tiên được oracle xác nhận. Giữ lịch candidate snapshots và chấm lại sau khi agent dừng để không lộ oracle. Bao gồm build, chờ tool, sửa, verify. Với lần trượt, ghi censored tại giới hạn, báo tỷ lệ đạt theo thời gian và restricted mean time-to-pass tới hạn chung (lượt chưa đạt tính hết hạn). Thêm median/p90 nếu đủ số hoàn tất, và chênh lệch ghép cặp. |
| Hiệu năng **sản phẩm** | Trên artifact đạt, chạy source/candidate với cùng dữ liệu, mức tải và máy. Tách cold start, warmup/JIT, p50/p95/p99 latency, throughput, CPU-time/request, peak RSS, I/O bytes. Ví dụ 5 warmup + 20 lần đo, đổi thứ tự ngẫu nhiên. Đưa khoảng bất định và liệt kê dự án không đạt nên không thể so hiệu năng. Một migration nhanh hoàn tất không chứng minh chương trình chạy nhanh hơn. |

**Ngưỡng đề xuất, chốt trước khi xem final.** Pilot 6 repo phải thu đủ ledger/candidate, ≥95% direct check trả được kết quả hợp lệ trên các phép thử adapter được hỗ trợ, mọi negative control nghiêm trọng bị chặn và mọi receipt cũ bị bác. Nếu không, sửa hạ tầng rồi lặp trên Dev. Qua 24 Dev, tiếp tục đầu tư khi C có ít nhất 3 project đạt thêm so với B, không có regression nghiêm trọng mới, đồng thời tổng USD và restricted mean time-to-pass không cao hơn A. Nếu chỉ tăng pass thì công bố đúng trade-off trên Dev và tối ưu tiếp, chưa mở final.

Với final, luôn công bố bảng đầy đủ dù thất bại. Chỉ gọi “đạt mục tiêu trên bộ benchmark” khi C ≥90/100 và không có project được đánh đạt khi còn lỗi bắt buộc. Chỉ gọi **đúng hơn, rẻ hơn và nhanh hơn agent đơn** khi chênh lệch pass ghép cặp dương, tỷ số tổng USD và thời gian đến đạt đều <1; mục tiêu thực dụng +≥10 điểm phần trăm, tiết kiệm ≥15% USD và ≥15% thời gian so với A. So C với B riêng. Đăng trước so sánh chính C/A, dùng exact McNemar cho pass và bootstrap ghép cặp theo repo, giữ strata, cho cost/time; dùng khoảng tin cậy đồng thời hoặc hiệu chỉnh Holm ba chỉ số trước khi công bố claim tổng hợp. Nếu CI còn chạm hòa, báo mức quan sát, chưa kết luận ưu thế. Hiệu năng runtime chỉ công bố trên workload đo riêng.

Ngay cả **90/100** có Wilson 95% xấp xỉ **82,6–94,5%** nếu coi project như mẫu độc lập phù hợp; đó không phải chứng minh tỷ lệ quần thể ≥90%. Muốn tuyên bố cận dưới 95% vượt 90% cần thiết kế lấy mẫu phù hợp và kết quả mạnh hơn (ví dụ 96/100 có cận dưới Wilson hai phía khoảng 90,2%). Không có test hữu hạn nào xác nhận mọi hành vi trên input vô hạn, state, lịch thread và môi trường chưa xét. Không công bố “SOTA” khi chưa chạy đối chứng gần nhất cùng contract, công cụ, version, chi phí và scorer.

### Ngân sách từng giai đoạn

Các số dưới đây là **trần ngân sách đề nghị**, chưa được duyệt; chi phí dự án chưa có quan sát đủ để dự báo bằng giá của một hàm. Công sức là ước lượng để đội phân việc, không nằm trong USD model. Đặt hard cap từ gateway/quota kế toán trước khi launch, dự trữ chi phí output đang bay và không khởi động cell thiếu ngân sách. Nếu backend chỉ đếm run mà không enforce được USD/token, chuyển sang endpoint có quota cho pilot hoặc dừng tại bước ngoại tuyến.

| Giai đoạn | Số lượt và giả định | Tổng đề nghị, thời gian và quy tắc dừng |
|---|---|---|
| 0. Reference/gate/graph lookup | Hai port lưu sẵn, trace gốc + ca năm 0001, source control, so bản phẳng | 0 USD model. 1–2 ngày kỹ sư để đóng gói/tái lập trên máy khác. Có thể triển khai phần đầu ngay. |
| 1. Smoke Dev của đường agent | 2 unit Dev × 3 arm × 1 = 6 lượt, ≤1.200 s/lượt, 2 USD/lượt. Ước tính thô khoảng **3,43 USD** nếu A bằng trung bình lịch sử (0,374), B và C bằng toolkit (0,671). | Trần **12 USD**, mỗi lượt 1 slot. Dừng nếu thiếu log chi phí hoặc cả đường CLI lẫn MCP không thu được evidence. Không suy rộng từ 6 lượt. |
| 2. Pilot dự án | 6 repo × 3 arm = 18, đề nghị ≤10 USD, 60 phút/lượt; 3–5 ngày để chuẩn bị. | **180 USD** tối đa, đo chi phí thực để sửa forecast. Không bắt đầu 24 repo khi pilot không đạt điều kiện hạ tầng. |
| 3. Dev 24 | Chạy phiên bản đóng băng trên toàn bộ 24 × 3 = 72 lượt, ≤15 USD và 90 phút/lượt. 6 repo đầu có thể xuất hiện lại chỉ ở Dev. | **1.080 USD**; nếu cần lặp hai seed bổ sung trên 6 repo thì thêm 36 × 15 = **540 USD** theo duyệt riêng. Dành 1–2 tuần chuẩn bị/chẩn đoán. |
| 4. Final | 100 × 3 = 300 lượt. Đề nghị dự phòng ≤25 USD và 120 phút/lượt, điều chỉnh dựa trên pilot **trước** khi khóa, không cấp thêm riêng cho một arm đang trượt. | **7.500 USD** model/tool biến đổi tối đa theo giả định. Dự trù riêng compute oracle theo đơn giá hạ tầng × giờ: 300 × 2 = 600 giờ-agent trần, cộng thời gian build/grade. Chỉ mở sau approval mới cho đúng protocol và dự toán đã hiệu chỉnh. |

Lưu append-only mỗi run gồm failed, refused, retry, missing và regression, kể cả khi sửa scorer; xuất manifest, review decisions, phiên bản, JSONL, snapshot candidate và lệnh chấm. Không ghi đè score cũ; nếu sửa chính sách sau khi mở final phải tuyên bố phân tích sau thực nghiệm và dùng cohort mới để xác nhận. Đây là thiếu sót thực tế cần sửa ở wrapper hiện tại: `scripts/loop.ts:63–72` có thể coi step xong chỉ từ trường `stopped`, trong khi `src/toolkit-cli/commands/bench.ts:38–43` còn trả lỗi vì arm mismatch/unpaired. Kiểm đủ bộ `project × arm × replicate` trước khi chốt kết quả.

## 7. Backlog theo phụ thuộc và lệnh chạy tiếp

| Thứ tự | Thành phần và thay đổi | Nghiệm thu, phép đo | Chi phí dự kiến |
|---|---|---|---|
| 1 | `src/bench/{harness,measurements,run-record,scorer}.ts`, `scripts/loop.ts`. Ghi trace span, explicit claim, candidate hash, capability/invocation; giữ port và chẩn đoán đúng version. | Rerender đúng bảng cũ. Fault injection thiếu một cell phải ra incomplete. Chấm mock port thành công/trượt độc lập với exit. Đối soát ledger, mỗi timeout có step và thời gian. | 1–2 ngày; 0 USD model. |
| 2 | `src/adapters/pairs`, `harness/node`, `harness/go`, `src/engine/differ.ts`. Viết contract probes cho int/float/bool/error hierarchy, Date zero/Invalid Date và miền không biểu diễn được. | Source-vs-source đạt, lỗi gieo bị bắt, mọi ca chẩn đoán được là khác hành vi, không gọi được, khác policy hay thiếu oracle. Không sửa scorer để 610 tự giảm. | 2–3 ngày; 0 USD model. |
| 3 | `src/engine`, `src/toolkit-cli/commands`, `src/mcp/tools.ts`, `templates/skills`. Direct check, typed error + CLI fallback, witness/receipt theo digest. Thu gọn context, chặn stale receipt tại consumer. | Cùng fixture cho CLI/MCP trả cùng status/witness. MCP lỗi vẫn có argv replay đúng. Candidate hoặc policy đổi một byte phải mất receipt, thiếu obligation không được xong. Đo được thời gian từng bước và token thực. | 3–5 ngày; smoke 6 lượt trần 12 USD sau duyệt. |
| 4 | `docs/rewe-research`, sau đó điểm nối giữa tool và engine. Thử Relate retrieval chỉ trên obligations có caller. | Mẫu store đã đọc được. Blind ablation mục 5 đủ mới quyết định ship backend. Khi thiếu cạnh phải giữ được trạng thái incomplete. Nếu bằng flat index thì dùng flat cho sản phẩm. | 1–2 ngày + 0 USD cho lookup; nếu thử agent, 12 ca × 2 arm × ≤2 USD = **48 USD**, duyệt riêng. |
| 5 | `src/adapters`, `harness`, project scorer mới dưới `src/bench`. Một driver module/CLI và một Java 9→23 driver; thêm contract delta, session fixture, golden release. | Một repo port + một repo upgrade chạy qua consumer thật; gieo một lỗi caller, một lỗi effect và một thay đổi được phép. Kết quả lần lượt fail/fail/pass đúng scope. Rồi mở 6 repo pilot. | 5–10 ngày cho lát cắt đầu; dùng ngân sách pilot. |
| 6 | `bench`, `scripts/bench-*`, evidence bundle, tài liệu cài đặt. Khóa frame, scorer độc lập và bộ 3 arm, chạy Dev rồi final. | 24 Dev trước, báo cả hồi quy. Final 100 chỉ chạy một vòng đã đăng ký. Publish đủ port/trace được phép chia sẻ hoặc trình chấm an toàn để bên thứ ba xác minh. | Theo bảng ngân sách; 100 dự án cần người quản lý oracle và hạ tầng riêng. |

**Lần kế tiếp nên chạy gì?** Dùng lệnh mở store và 2 lệnh gate ở trên trước; chi phí provider **0 USD**. Kiểm tính nhất quán của evidence từ gốc repo bằng:

```powershell
npm.cmd run build:scripts
npm.cmd run evidence-check
```

Hai lệnh đã chạy thành công trong lượt audit: 403 entry, 665 anchor, 53 audit chain, một iteration với 45 run ID. Lần đầu gọi trực tiếp bundle cũ trong `dist-scripts` gặp 217 lỗi anchor vì bundle cũ hơn source. Build lại từ đúng checkout rồi kiểm đã qua. Tạo bảng trong bộ nhớ từ commit cho kết quả **bằng từng byte** với `benchmark-table.md`. Kiểm này xác nhận số đã xuất và tính nhất quán của artifact, không biến score thành bảo chứng ngữ nghĩa.

**Lần chạy agent kế tiếp sau hạng mục 1–3 và duyệt 12 USD.** Chọn 2 unit Dev `tsgo-datefns-isvalid` và `pygo-calendar-isleap`, CLI 0.172.0, yêu cầu `gpt-6.2-sol/high` nếu còn truy cập, N=1, concurrency=1, quota 2 USD và 1.200 s mỗi cell, cùng prompt và fixture, không dùng SIE/StepFun phụ. Dùng một iteration ID mới và manifest approval của chính lần chạy, có ngày hết hạn, quota và SHA bundle. Nếu model/version không còn sẵn có, pin model có thể chạy cho cả ba arm và thiết lập baseline mới. Lệnh **hiện có** cho hai arm cũ, chỉ dùng khi đã thỏa các điều kiện này:

```powershell
$ids = 'tsgo-datefns-isvalid','pygo-calendar-isleap'
foreach ($id in $ids) {
  node dist/toolkit-cli.js bench --task $id --iteration 2 --repetitions 1 --arms both --concurrency 1
  if ($LASTEXITCODE -ne 0) { break }
}
```

CLI hiện chỉ nhận `both|baseline|toolkit`. Để đủ **ba arm** cùng randomization, backlog phải thêm runner nhận manifest và checksum từng variant; giao diện đề xuất là `rewe bench run --manifest <frozen-smoke.json> --approval <approval-for-this-run.json>`. Chưa có lệnh này ở HEAD. Không ghép kết quả 2 arm cũ với C chạy ở thời điểm/model khác để chốt ưu thế. Approval ngày 09/12 chỉ cho các lượt bắt đầu trước 16:30 UTC hôm đó; giới hạn Team 400 lượt không chuyển sang nghiên cứu này. Đợt này đã chạy replay cục bộ, kiểm evidence và Relate; số lượt benchmark agent tính phí mới bằng **0**. [Approval gốc và amendment](../../bench/owner-approval.json) · [Các flag thật của bench](../../src/toolkit-cli/commands/bench.ts)
