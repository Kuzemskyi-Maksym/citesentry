/** Held-out set: written after the fixes made on dataset.json, and not used to change the code. */
import { writeFileSync } from 'node:fs';

type Row = [raw: string, note: string];

const correct: Row[] = [
  ['Turing, A. M. (1950). Computing machinery and intelligence. Mind, LIX(236), 433–460. https://doi.org/10.1093/mind/LIX.236.433', 'Roman volume number'],
  ['Dijkstra E. W. A note on two problems in connexion with graphs. Numerische Mathematik. 1959. Vol. 1, No. 1. P. 269–271. DOI: 10.1007/BF01386390', 'algorithms'],
  ['Rosenblatt F. The perceptron: a probabilistic model for information storage and organization in the brain. Psychol Rev. 1958;65(6):386-408. doi:10.1037/h0042519', 'psychology, abbreviated journal'],
  ['S. Brin and L. Page, "The anatomy of a large-scale hypertextual Web search engine," Computer Networks and ISDN Systems, vol. 30, no. 1–7, pp. 107–117, 1998.', 'no DOI'],
  ['C. Szegedy et al., "Going deeper with convolutions," in Proc. IEEE Conf. Comput. Vis. Pattern Recognit. (CVPR), 2015, pp. 1–9, doi: 10.1109/CVPR.2015.7298594.', 'conference'],
  ["Hirsch, J. E. (2005). An index to quantify an individual's scientific research output. Proceedings of the National Academy of Sciences, 102(46), 16569–16572. https://doi.org/10.1073/pnas.0507655102", 'scientometrics'],
  ['Cohen, J. (1960). A coefficient of agreement for nominal scales. Educational and Psychological Measurement, 20(1), 37–46.', 'statistics, no DOI'],
  ['Ioannidis JPA. Why most published research findings are false. PLoS Med. 2005;2(8):e124. doi:10.1371/journal.pmed.0020124', 'medicine'],
  ['Бочковий О. В., Ханькевич А. М. До питання оцінки ефективності діяльності правоохоронних органів на підставі офіційної статистики у сфері забезпечення громадської безпеки. Пропілеї права та безпеки. 2022. № 1. С. 69–73. DOI: 10.32620/pls.2022.1.09', 'Ukrainian journal'],
  ['Fornasier J., Kuzmishchev O. H., Ivchenko A. V. Disposal of the Dead in Recently Abandoned Settlement Areas — an Evidence of the Siege of Olbia Pontica by Zopyrion? Arheologia. 2024. No. 1. P. 25–68.', 'Ukrainian journal in English, no DOI'],
];
const planted: Row[] = [
  ['Metropolis N, Rosenbluth AW, Rosenbluth MN, Teller AH, Teller E. Equation of state calculations by fast computing machines. J Chem Phys. 1963;21(6):1087-1092. doi:10.1063/1.1699114', 'year: 1963 instead of 1953'],
  ['J. Kittler, "A threshold selection method from gray-level histograms," IEEE Transactions on Systems, Man, and Cybernetics, vol. 9, no. 1, pp. 62–66, 1979, doi: 10.1109/TSMC.1979.4310076.', 'author replaced (Otsu)'],
  ['Diffie, W., & Hellman, M. (1976). New directions in cryptography. Communications of the ACM, 22(6), 644–654. https://doi.org/10.1109/TIT.1976.1055638', 'journal: Communications of the ACM instead of IEEE Transactions on Information Theory'],
  ['Zadeh L. A. Fuzzy sets. Information and Control. 1975. Vol. 8, No. 3. P. 338–353. DOI: 10.1016/S0019-9958(65)90241-X', 'year: 1975 instead of 1965'],
  ['Hopfield, J. J. (1982). Neural circuits and biological systems with emergent cooperative abilities. Proceedings of the National Academy of Sciences, 79(8), 2554–2558. https://doi.org/10.1073/pnas.79.8.2554', 'title: reworded'],
  ['Salton G, Wong A, Yang CS. A vector space model for automatic indexing. Commun ACM. 1975;18(11):613-620. doi:10.1007/BF01386390', 'DOI: belongs to another real article'],
  ['Boguslaev V., Kachan O. Determination of energy parameters of Ni+Al2O3 powder particles in a supersonic nozzle during cold gas-dynamic spraying using the analytical method. Innovative Materials and Technologies in Metallurgy and Mechanical Engineering. 2022. No. 2. P. 64–70. DOI: 10.15588/1607-6885-2022-2-11', 'authors: all replaced'],
];
const invented: Row[] = [
  ['Albrecht-Moreno, S., & Tan, B. (2020). Reinforcement learning for adaptive museum lighting under conservation constraints. Applied Intelligence for Heritage, 6(2), 77–94. https://doi.org/10.1007/s41099-020-00188-7', 'invented DOI and journal'],
  ['R. Fennimore, K. Obuya, and D. Strand, "Latency-aware consensus for satellite edge clusters," IEEE Trans. Orbital Comput., vol. 3, no. 1, pp. 14–29, 2022.', 'no DOI'],
  ['Novotna P, Ferreira-Lund J. Vitamin K2 supplementation and vestibular recovery in older pilots: a crossover trial. J Aerosp Geriatr Med. 2018;11(3):145-153. doi:10.1097/JAGM.0000000000000412', 'invented DOI and journal'],
  ['Савицький П. Р., Левандовська О. М. Когнітивні моделі довіри до банкоматів у малих містах України. Економіка та держава. 2019. № 8. С. 41–47.', 'Ukrainian, no DOI'],
  ['Mirzoyan, T., & Blackwood, E. (2015). Acoustic fingerprints of failing wind turbine gearboxes: A transfer learning approach. Renewable Energy, 83, 1190–1204. https://doi.org/10.1016/j.renene.2015.99.031', 'real journal, invented DOI'],
  ['Castellanos, H., Iyer, P., & Moberg, L. (2023). Do language models dream of citations? Measuring reference drift in long conversations. Transactions of Computational Scholarship, 2(1), 1–24.', 'invented journal, no DOI'],
  ['Гнатенко Ю. І., Стрижак В. В. Метод стиснення сейсмограм на основі фрактальних словників. Вісник НТУУ «КПІ». Інформатика, управління та обчислювальна техніка. 2017. № 65. С. 88–95.', 'Ukrainian, no DOI'],
];
const rows = (list: Row[], prefix: string, expected: string) => list.map(([raw, note], i) => ({ id: `${prefix}${String(i + 1).padStart(2, '0')}`, expected, note, raw }));
const all = [...rows(correct, 'h-real-', 'verified'), ...rows(planted, 'h-error-', 'mismatch'), ...rows(invented, 'h-fake-', 'not_found')];
writeFileSync(new URL('./holdout.json', import.meta.url), `${JSON.stringify(all, null, 2)}\n`);
console.log(`${all.length} references written`);
