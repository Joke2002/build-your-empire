// Sample question bank (development / demo content). Teachers create their own in the Question Bank.
type D = "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT";
type S = "MATH" | "LOGIC" | "ALGORITHMS" | "CS" | "PROGRAMMING" | "IT";

export interface SeedQuestion {
  type: "MULTIPLE_CHOICE" | "TRUE_FALSE" | "NUMERIC" | "SHORT_TEXT" | "CODE_OUTPUT" | "FIND_ERROR" | "ORDERING" | "IMAGE";
  subject: S;
  difficulty: D;
  prompt: string;
  options?: { text: string; isCorrect?: boolean }[];
  answerKey?: { value?: number; tolerance?: number; accepted?: string[]; line?: number };
  codeSnippet?: string;
  imageUrl?: string;
  explanation: string;
  timeLimitSec?: number;
}

const mc = (subject: S, difficulty: D, prompt: string, correct: string, wrong: string[], explanation: string): SeedQuestion => ({
  type: "MULTIPLE_CHOICE", subject, difficulty, prompt, explanation,
  options: [{ text: correct, isCorrect: true }, ...wrong.map((text) => ({ text }))],
});
const tf = (subject: S, difficulty: D, prompt: string, truth: boolean, explanation: string): SeedQuestion => ({
  type: "TRUE_FALSE", subject, difficulty, prompt, explanation,
  options: [{ text: "True", isCorrect: truth }, { text: "False", isCorrect: !truth }],
});
const num = (subject: S, difficulty: D, prompt: string, value: number, explanation: string, tolerance = 0): SeedQuestion => ({
  type: "NUMERIC", subject, difficulty, prompt, explanation, answerKey: { value, tolerance },
});

export const SEED_QUESTIONS: SeedQuestion[] = [
  // ───── Mathematics ─────
  num("MATH", "BEGINNER", "What is 12 × 8?", 96, "12 × 8 = 96."),
  num("MATH", "BEGINNER", "What is 15% of 200?", 30, "0.15 × 200 = 30."),
  mc("MATH", "BEGINNER", "Which number is prime?", "29", ["21", "27", "33"], "29 has no divisors other than 1 and itself."),
  num("MATH", "BEGINNER", "Solve for x: 3x + 5 = 20", 5, "3x = 15, so x = 5."),
  tf("MATH", "BEGINNER", "The sum of the angles of a triangle is 180°.", true, "This holds for every triangle in a plane."),
  num("MATH", "INTERMEDIATE", "The area of a circle with radius 3 (use π ≈ 3.14). Round to one decimal.", 28.3, "π·r² = 3.14 × 9 = 28.26 ≈ 28.3.", 0.1),
  mc("MATH", "INTERMEDIATE", "What is the derivative of x²?", "2x", ["x", "x²/2", "2"], "d/dx xⁿ = n·xⁿ⁻¹."),
  num("MATH", "INTERMEDIATE", "What is 2¹⁰?", 1024, "2¹⁰ = 1024."),
  num("MATH", "INTERMEDIATE", "A rectangle is 7 m by 12 m. What is its perimeter in metres?", 38, "2 × (7 + 12) = 38."),
  mc("MATH", "ADVANCED", "How many ways can 5 different books be arranged on a shelf?", "120", ["25", "60", "3125"], "5! = 120."),
  num("MATH", "ADVANCED", "What is log₂(64)?", 6, "2⁶ = 64."),
  num("MATH", "EXPERT", "Sum of the first 100 positive integers?", 5050, "n(n+1)/2 = 100·101/2 = 5050."),

  // ───── Logic ─────
  tf("LOGIC", "BEGINNER", "If all cats are animals and Tom is a cat, then Tom is an animal.", true, "A classic syllogism."),
  mc("LOGIC", "BEGINNER", "What comes next: 2, 4, 8, 16, …", "32", ["18", "24", "30"], "Each term doubles."),
  mc("LOGIC", "BEGINNER", "Which statement is the negation of “It is raining”?", "It is not raining", ["It is sunny", "It will rain", "It rained"], "Negation simply reverses the truth value."),
  tf("LOGIC", "INTERMEDIATE", "(A AND B) is true whenever A is true.", false, "B must also be true."),
  mc("LOGIC", "INTERMEDIATE", "A ⇒ B is false only when…", "A is true and B is false", ["A is false and B is true", "both are false", "both are true"], "An implication fails only when the premise holds and the conclusion doesn't."),
  num("LOGIC", "INTERMEDIATE", "How many rows does the truth table of 3 variables have?", 8, "2³ = 8."),
  mc("LOGIC", "ADVANCED", "Which is equivalent to NOT (A OR B)?", "(NOT A) AND (NOT B)", ["(NOT A) OR (NOT B)", "A AND B", "NOT A OR B"], "De Morgan's law."),
  { type: "ORDERING", subject: "LOGIC", difficulty: "INTERMEDIATE", prompt: "Order from smallest to largest.", options: [{ text: "0.05" }, { text: "1/4" }, { text: "0.3" }, { text: "1/2" }], explanation: "0.05 < 0.25 < 0.3 < 0.5." },
  mc("LOGIC", "EXPERT", "Three switches, one bulb in another room, one visit. Which property of the bulb lets you identify the right switch?", "Heat", ["Colour", "Brightness", "Sound"], "Turn one on for a while, off, turn another on — then feel the bulb's warmth."),

  // ───── Algorithms ─────
  mc("ALGORITHMS", "BEGINNER", "What is an algorithm?", "A finite sequence of steps solving a problem", ["A programming language", "A computer part", "A kind of virus"], "Algorithms are step-by-step procedures."),
  { type: "ORDERING", subject: "ALGORITHMS", difficulty: "BEGINNER", prompt: "Put the steps of making tea in order.", options: [{ text: "Boil water" }, { text: "Put a tea bag in the cup" }, { text: "Pour hot water into the cup" }, { text: "Wait 3 minutes" }], explanation: "Sequencing is the first idea of algorithms." },
  mc("ALGORITHMS", "INTERMEDIATE", "What is the time complexity of binary search?", "O(log n)", ["O(n)", "O(n²)", "O(1)"], "Each step halves the search range."),
  num("ALGORITHMS", "INTERMEDIATE", "Binary search on a sorted list of 1024 items needs at most how many comparisons?", 11, "⌊log₂ 1024⌋ + 1 = 11.", 1),
  mc("ALGORITHMS", "INTERMEDIATE", "Which data structure works as First-In-First-Out?", "Queue", ["Stack", "Tree", "Hash table"], "Queues are FIFO, stacks are LIFO."),
  { type: "ORDERING", subject: "ALGORITHMS", difficulty: "ADVANCED", prompt: "Order these complexities from fastest to slowest growth.", options: [{ text: "O(1)" }, { text: "O(log n)" }, { text: "O(n)" }, { text: "O(n log n)" }, { text: "O(n²)" }], explanation: "Constant < logarithmic < linear < linearithmic < quadratic." },
  mc("ALGORITHMS", "ADVANCED", "Which sort is O(n log n) in the worst case?", "Merge sort", ["Quick sort", "Bubble sort", "Insertion sort"], "Quick sort degrades to O(n²) in the worst case."),
  mc("ALGORITHMS", "ADVANCED", "Dijkstra's algorithm finds…", "Shortest paths from one vertex", ["A minimum spanning tree", "Strongly connected components", "A topological order"], "It works for non-negative edge weights."),
  num("ALGORITHMS", "ADVANCED", "How many edges does a tree with 10 vertices have?", 9, "A tree with n vertices has n − 1 edges."),
  mc("ALGORITHMS", "EXPERT", "Which technique solves the 0/1 knapsack problem in pseudo-polynomial time?", "Dynamic programming", ["Greedy choice", "Binary search", "Backtracking only"], "DP over capacity gives O(n·W)."),
  num("ALGORITHMS", "EXPERT", "Fibonacci with memoization: how many distinct subproblems for fib(30) (counting fib(0)…fib(30))?", 31, "Each of fib(0)…fib(30) is computed once."),

  // ───── Computer Science ─────
  mc("CS", "BEGINNER", "What does CPU stand for?", "Central Processing Unit", ["Computer Personal Unit", "Central Program Utility", "Control Processing User"], "The CPU executes instructions."),
  num("CS", "BEGINNER", "How many bits are in one byte?", 8, "1 byte = 8 bits."),
  { type: "SHORT_TEXT", subject: "CS", difficulty: "BEGINNER", prompt: "Write the binary representation of decimal 5.", answerKey: { accepted: ["101", "0101", "00000101"] }, explanation: "5 = 4 + 1 = 101₂." },
  num("CS", "INTERMEDIATE", "Convert binary 1101 to decimal.", 13, "8 + 4 + 0 + 1 = 13."),
  mc("CS", "INTERMEDIATE", "Which memory is lost when power is turned off?", "RAM", ["SSD", "ROM", "Hard disk"], "RAM is volatile."),
  { type: "SHORT_TEXT", subject: "CS", difficulty: "INTERMEDIATE", prompt: "Write decimal 255 in hexadecimal.", answerKey: { accepted: ["FF", "0xFF", "ff"] }, explanation: "255 = 15·16 + 15 = FF." },
  tf("CS", "ADVANCED", "Every problem solvable by a computer can be solved in polynomial time.", false, "Many decidable problems are not known (or proven not) to be in P."),
  mc("CS", "ADVANCED", "Which logic gate outputs 1 only when inputs differ?", "XOR", ["AND", "OR", "NAND"], "Exclusive OR."),
  num("CS", "EXPERT", "How many distinct values can a 16-bit unsigned integer hold?", 65536, "2¹⁶ = 65 536."),

  // ───── Programming ─────
  { type: "CODE_OUTPUT", subject: "PROGRAMMING", difficulty: "BEGINNER", prompt: "What does this Python code print?", codeSnippet: "x = 3\ny = 4\nprint(x + y * 2)", answerKey: { accepted: ["11"] }, explanation: "Multiplication first: 4·2 = 8, then 3 + 8 = 11." },
  mc("PROGRAMMING", "BEGINNER", "Which keyword starts a loop in Python?", "for", ["loop", "repeat", "each"], "`for` and `while` start loops."),
  { type: "CODE_OUTPUT", subject: "PROGRAMMING", difficulty: "BEGINNER", prompt: "What does this print?", codeSnippet: "name = \"Ala\"\nprint(name * 2)", answerKey: { accepted: ["AlaAla"] }, explanation: "Multiplying a string repeats it." },
  { type: "FIND_ERROR", subject: "PROGRAMMING", difficulty: "BEGINNER", prompt: "Which line contains the error?", codeSnippet: "numbers = [1, 2, 3]\ntotal = 0\nfor n in numbers\n    total += n\nprint(total)", answerKey: { line: 3 }, explanation: "The `for` line is missing a colon." },
  tf("PROGRAMMING", "BEGINNER", "In Python, list indexes start at 0.", true, "The first element is at index 0."),
  { type: "CODE_OUTPUT", subject: "PROGRAMMING", difficulty: "INTERMEDIATE", prompt: "What does this print?", codeSnippet: "total = 0\nfor i in range(1, 5):\n    total += i\nprint(total)", answerKey: { accepted: ["10"] }, explanation: "1 + 2 + 3 + 4 = 10 (range excludes 5)." },
  { type: "FIND_ERROR", subject: "PROGRAMMING", difficulty: "INTERMEDIATE", prompt: "This function should return the largest number. Which line is wrong?", codeSnippet: "def biggest(nums):\n    best = nums[0]\n    for n in nums:\n        if n < best:\n            best = n\n    return best", answerKey: { line: 4 }, explanation: "It should be `n > best`." },
  mc("PROGRAMMING", "INTERMEDIATE", "What is the value of len([1, [2, 3], 4])?", "3", ["4", "2", "5"], "The nested list counts as one element."),
  { type: "CODE_OUTPUT", subject: "PROGRAMMING", difficulty: "INTERMEDIATE", prompt: "What does this JavaScript print?", codeSnippet: "const a = [5, 1, 4];\na.push(2);\nconsole.log(a.length);", answerKey: { accepted: ["4"] }, explanation: "push adds one element." },
  { type: "CODE_OUTPUT", subject: "PROGRAMMING", difficulty: "ADVANCED", prompt: "What does this print?", codeSnippet: "def f(n):\n    if n <= 1:\n        return 1\n    return n * f(n - 1)\nprint(f(5))", answerKey: { accepted: ["120"] }, explanation: "Recursive factorial: 5! = 120." },
  { type: "FIND_ERROR", subject: "PROGRAMMING", difficulty: "ADVANCED", prompt: "Binary search loops forever on some inputs. Which line causes it?", codeSnippet: "def search(a, x):\n    lo, hi = 0, len(a) - 1\n    while lo <= hi:\n        mid = (lo + hi) // 2\n        if a[mid] < x:\n            lo = mid\n        elif a[mid] > x:\n            hi = mid - 1\n        else:\n            return mid\n    return -1", answerKey: { line: 6 }, explanation: "`lo = mid` can stop progress; it must be `lo = mid + 1`." },
  mc("PROGRAMMING", "ADVANCED", "What does `[x*x for x in range(4)]` produce?", "[0, 1, 4, 9]", ["[1, 4, 9, 16]", "[0, 2, 4, 6]", "[0, 1, 2, 3]"], "Squares of 0..3."),
  { type: "CODE_OUTPUT", subject: "PROGRAMMING", difficulty: "EXPERT", prompt: "What does this print?", codeSnippet: "a = [1, 2, 3]\nb = a\nb.append(4)\nprint(len(a))", answerKey: { accepted: ["4"] }, explanation: "`b` refers to the same list object as `a`." },
  { type: "ORDERING", subject: "PROGRAMMING", difficulty: "INTERMEDIATE", prompt: "Order the steps of the edit–run–debug cycle.", options: [{ text: "Write code" }, { text: "Run the program" }, { text: "Read the error" }, { text: "Fix the bug" }], explanation: "Programming is iterative." },

  // ───── Information Technology ─────
  mc("IT", "BEGINNER", "Which of these is an operating system?", "Linux", ["Chrome", "Excel", "Wi-Fi"], "Linux, Windows and macOS are operating systems."),
  tf("IT", "BEGINNER", "A strong password should include letters, numbers and symbols.", true, "Variety makes passwords harder to guess."),
  mc("IT", "BEGINNER", "What does “www” stand for?", "World Wide Web", ["World Web Wide", "Wide World Web", "Web World Wide"], "The web runs on top of the internet."),
  mc("IT", "INTERMEDIATE", "What does DNS do?", "Turns domain names into IP addresses", ["Encrypts files", "Speeds up the CPU", "Stores passwords"], "DNS is the internet's phone book."),
  mc("IT", "INTERMEDIATE", "Which protocol secures web traffic?", "HTTPS", ["HTTP", "FTP", "SMTP"], "HTTPS = HTTP over TLS."),
  num("IT", "INTERMEDIATE", "How many megabytes are in one gigabyte (binary, 2¹⁰)?", 1024, "1 GiB = 1024 MiB."),
  mc("IT", "ADVANCED", "What is phishing?", "Tricking people into revealing data via fake messages", ["A kind of firewall", "A backup method", "A network cable"], "Always check the sender and the link."),
  mc("IT", "EXPERT", "IPv4 addresses have how many bits?", "32", ["64", "128", "16"], "IPv6 uses 128 bits."),
];
