/** Source of eval/dataset.json. Edit the lists here, then run `npx tsx eval/build-dataset.ts`. */
import { writeFileSync } from 'node:fs';

type Row = [raw: string, note: string];

/** Real works, cited correctly. */
const correct: Row[] = [
  ['Shannon, C. E. (1948). A mathematical theory of communication. Bell System Technical Journal, 27(3), 379–423. https://doi.org/10.1002/j.1538-7305.1948.tb01338.x', 'information theory'],
  ['Breiman L. Random forests. Machine Learning. 2001;45(1):5-32. doi:10.1023/A:1010933404324', 'machine learning'],
  ['C. Cortes and V. Vapnik, "Support-vector networks," Machine Learning, vol. 20, no. 3, pp. 273–297, 1995.', 'machine learning, no DOI'],
  ['Devlin, J., Chang, M.-W., Lee, K., & Toutanova, K. (2019). BERT: Pre-training of deep bidirectional transformers for language understanding. In Proceedings of NAACL-HLT 2019 (pp. 4171–4186). https://doi.org/10.18653/v1/N19-1423', 'NLP, conference'],
  ['Kingma, D. P., & Ba, J. (2014). Adam: A method for stochastic optimization. arXiv:1412.6980.', 'arXiv preprint'],
  ['Silver D, Huang A, Maddison CJ, et al. Mastering the game of Go with deep neural networks and tree search. Nature. 2016;529(7587):484-489. doi:10.1038/nature16961', 'AI'],
  ['Mnih, V., Kavukcuoglu, K., Silver, D., et al. (2015). Human-level control through deep reinforcement learning. Nature, 518(7540), 529–533.', 'AI, no DOI'],
  ['Chen T., Guestrin C. XGBoost: A Scalable Tree Boosting System. Proceedings of the 22nd ACM SIGKDD International Conference on Knowledge Discovery and Data Mining. 2016. P. 785–794. DOI: 10.1145/2939672.2939785', 'conference'],
  ['Benjamini Y, Hochberg Y. Controlling the false discovery rate: a practical and powerful approach to multiple testing. J R Stat Soc Series B. 1995;57(1):289-300.', 'statistics, abbreviated journal, no DOI'],
  ['Kahneman, D., & Tversky, A. (1979). Prospect theory: An analysis of decision under risk. Econometrica, 47(2), 263–291. https://doi.org/10.2307/1914185', 'economics'],
  ['Akerlof, G. A. (1970). The market for "lemons": Quality uncertainty and the market mechanism. The Quarterly Journal of Economics, 84(3), 488–500. https://doi.org/10.2307/1879431', 'economics, quotes inside the title'],
  ['Granovetter, M. S. (1973). The strength of weak ties. American Journal of Sociology, 78(6), 1360–1380.', 'sociology, no DOI'],
  ['Higgs P. W. Broken symmetries and the masses of gauge bosons. Physical Review Letters. 1964. Vol. 13, No. 16. P. 508–509. DOI: 10.1103/PhysRevLett.13.508', 'physics'],
  ['B. P. Abbott et al., "Observation of gravitational waves from a binary black hole merger," Phys. Rev. Lett., vol. 116, no. 6, p. 061102, 2016.', 'physics, abbreviated journal, no DOI'],
  ['Novoselov KS, Geim AK, Morozov SV, et al. Electric field effect in atomically thin carbon films. Science. 2004;306(5696):666-669. doi:10.1126/science.1102896', 'materials'],
  ['Sanger F, Nicklen S, Coulson AR. DNA sequencing with chain-terminating inhibitors. Proc Natl Acad Sci U S A. 1977;74(12):5463-5467.', 'biology, no DOI'],
  ['Altschul SF, Gish W, Miller W, Myers EW, Lipman DJ. Basic local alignment search tool. J Mol Biol. 1990;215(3):403-410. doi:10.1016/S0022-2836(05)80360-2', 'bioinformatics, brackets in DOI'],
  ['Takahashi, K., & Yamanaka, S. (2006). Induction of pluripotent stem cells from mouse embryonic and adult fibroblast cultures by defined factors. Cell, 126(4), 663–676. https://doi.org/10.1016/j.cell.2006.07.024', 'biology'],
  ['Polack FP, Thomas SJ, Kitchin N, et al. Safety and efficacy of the BNT162b2 mRNA Covid-19 vaccine. N Engl J Med. 2020;383(27):2603-2615. doi:10.1056/NEJMoa2034577', 'medicine'],
  ['Rockström, J., Steffen, W., Noone, K., et al. (2009). A safe operating space for humanity. Nature, 461(7263), 472–475. https://doi.org/10.1038/461472a', 'environment'],
  ['R. L. Rivest, A. Shamir, and L. Adleman, "A method for obtaining digital signatures and public-key cryptosystems," Communications of the ACM, vol. 21, no. 2, pp. 120–126, 1978, doi: 10.1145/359340.359342.', 'cryptography'],
  ['L. Lamport, "Time, clocks, and the ordering of events in a distributed system," Commun. ACM, vol. 21, no. 7, pp. 558–565, 1978.', 'distributed systems, no DOI'],
  ['Фісенко Т. В., Балюн О. О., Росковінська Ю. Ю. Гендерна стереотипізація в рекламі. Обрії друкарства. 2023. № 2(14). С. 226–242. DOI: 10.20535/2522-1078.2023.2(14).295400', 'Ukrainian journal, KPI'],
  ['Горбатий І. В. Радіочастотний 4-канальний фазоповертач у діапазоні 0-360° з цифровим керуванням для телекомунікаційних систем з амплітудною модуляцією багатьох складових. Вісті вищих учбових закладів. Радіоелектроніка. 2022. Т. 65, № 5. С. 297–308. DOI: 10.20535/S002134702205003X', 'Ukrainian journal, KPI, full stop inside the journal name'],
  ['Зінченко Д. С. Економічний розвиток підприємства і економічна безпека підприємства: ґенеза, взаємний вплив та взаємозалежність. Економічний вісник Національного технічного університету України «Київський політехнічний інститут». 2021. № 18. DOI: 10.20535/2307-5651.18.2021.240435', 'Ukrainian journal, KPI'],
  ['Yakovyna V. S., Uhrynovskyi B. V. Android software aging and rejuvenation model considering the battery charge. Radio Electronics, Computer Science, Control. 2021. No. 4. P. 140–148. DOI: 10.15588/1607-3274-2021-4-13', 'Ukrainian journal in English, issue of 2021 registered with year 2022'],
  ['Кучук Н. Г., Мерлак В. Ю. Метод перерозподілу ресурсів університетської системи e-learning на гіперконвергентній платформі. Радіоелектронні і комп’ютерні системи. 2019. № 1. С. 91–98.', 'Ukrainian journal, no DOI'],
  ['Ежекторний детонаційний двигун на екологічно чистих компонентах палива / О. В. Сосновська та ін. Авіаційно-космічна техніка і технологія. 2021. № 4. С. 20–27. DOI: 10.32620/aktt.2021.4.03', 'Ukrainian journal, ДСТУ layout with a slash'],
  ['Войтер А. П., Доронін М. І., Ковальов О. М., Мазний І. О. Тестер для спектрометричних аналого-цифрових перетворювачів. Ядерна фізика та енергетика. 2018. Т. 19, № 1. С. 74–79. DOI: 10.15407/jnpae2018.01.074', 'Ukrainian citation of a record with romanised authors'],
  ['Zhyla S. S., Tserne E. O., Popov A. V. et al. Optimization of radio system structures for direction finding of signal sources with completely known parameters. Radio Electronics, Computer Science, Control. 2024. No. 4. P. 27–40. DOI: 10.15588/1607-3274-2024-4-3', 'Ukrainian journal in English'],
];

/** Real works with one planted mistake. The note names the mistake. */
const planted: Row[] = [
  ['Goodfellow, I., Pouget-Abadie, J., Mirza, M., et al. (2016). Generative adversarial networks. Communications of the ACM, 63(11), 139–144. https://doi.org/10.1145/3422622', 'year: 2016 instead of 2020'],
  ['O. Ronneberger, P. Fischer, and T. Brox, "U-Net: Convolutional networks for biomedical image segmentation," in Medical Image Computing and Computer-Assisted Intervention, 2019, pp. 234–241, doi: 10.1007/978-3-319-24574-4_28.', 'year: 2019 instead of 2015'],
  ['LeCun, Y., & Bottou, L. (1986). Learning representations by back-propagating errors. Nature, 323(6088), 533–536. https://doi.org/10.1038/323533a0', 'authors: all replaced (Rumelhart, Hinton, Williams)'],
  ['Kohn W, Hohenberg P. Self-consistent equations including exchange and correlation effects. Phys Rev. 1965;140(4A):A1133-A1138. doi:10.1103/PhysRev.140.A1133', 'authors: second author replaced (Sham)'],
  ['Barabási, A.-L., & Albert, R. (1999). Emergence of scaling in random networks. Nature, 286(5439), 509–512. https://doi.org/10.1126/science.286.5439.509', 'journal: Nature instead of Science'],
  ["Watts, D. J., & Strogatz, S. H. (1998). Collective dynamics of 'small-world' networks. Physical Review Letters, 393(6684), 440–442.", 'journal: Physical Review Letters instead of Nature, no DOI'],
  ['A. Krizhevsky, I. Sutskever, and G. E. Hinton, "ImageNet recognition with very deep residual neural networks," Communications of the ACM, vol. 60, no. 6, pp. 84–90, 2017, doi: 10.1145/3065386.', 'title: reworded'],
  ['Bandura, A. (1977). Self-efficacy: A critical theory of behavioral learning. Psychological Review, 84(2), 191–215. https://doi.org/10.1037/0033-295X.84.2.191', 'title: reworded'],
  ['Dean J, Ghemawat S. MapReduce: simplified data processing on large clusters. Commun ACM. 2008;51(1):107-113. doi:10.1145/359340.359342', 'DOI: belongs to another real article'],
  ['Lowe, D. G. (2004). Distinctive image features from scale-invariant keypoints. International Journal of Computer Vision, 60(2), 91–110. https://doi.org/10.1023/B:VISI.0000029664.99615.49', 'DOI: two digits swapped, not registered'],
  ['Fama E. F. Efficient capital markets: a review of theory and empirical work. The Journal of Finance. 1971. Vol. 25, No. 2. P. 383–417. DOI: 10.2307/2325486', 'year: 1971 instead of 1970, inside the ±1 tolerance by design'],
  ['Tibshirani R. Regression shrinkage and selection via the lasso. J R Stat Soc Series B. 2006;58(1):267-288.', 'year: 2006 instead of 1996, no DOI'],
  ['Venter JC, Linton LM, Birren B, et al. Initial sequencing and analysis of the human genome. Nature. 2001;409(6822):860-921. doi:10.1038/35057062', 'authors: first author replaced (Lander)'],
  ['Дибир А. Г., Кирпікін А. А., Пекельний М. І. Щодо питання про раціональну форму пресованого бульбокосинця. Відкриті інформаційні та комп’ютерні інтегровані технології. 2015. № 87. С. 165–172. DOI: 10.32620/oikit.2020.87.09', 'year: 2015 instead of 2020, Ukrainian'],
  ['Шевченко О. П., Коваль І. М. Microfungi of Mykhailivska Tsilyna Nature Reserve. Ukrainian Botanical Journal. 2022. Vol. 79, No. 1. P. 35–50. DOI: 10.15407/ukrbotj79.01.035', 'authors: all replaced'],
];

/** Invented works. eval/check-fabricated.ts looks for them in every index. */
const invented: Row[] = [
  ['Halvorsen, T. R., & Quiñones-Beltrán, M. (2021). Curriculum distillation of sparse vision transformers for low-power marine drones. IEEE Transactions on Embedded Perception, 12(4), 455–471. https://doi.org/10.1109/TEP.2021.3098817', 'invented DOI and journal'],
  ['Petrossian L, Adeyemi FK, Zhou W. Gut microbiome signatures predict response to remote cognitive therapy in adolescents: a double-blind trial. Lancet Digit Psychiatry. 2022;4(7):e512-e523. doi:10.1016/S2589-7500(22)00917-6', 'invented DOI'],
  ['S. Marchetti and J. Oduya, "Provably fair load shedding for serverless graph databases," in Proc. ACM Symp. Cloud Data Fairness, 2023, pp. 88–101.', 'no DOI'],
  ['Lindgren, P., Kowalczuk, A., & Mbeki, S. (2019). Quantum annealing schedules for municipal snow removal routing. Operations Research Letters, 47(9), 733–741. https://doi.org/10.1016/j.orl.2019.11.932', 'real journal, invented DOI'],
  ['Гриценко В. М., Одинак Р. С. Нейромережеве прогнозування вологості ґрунту за акустичними шумами дощу. Радіоелектроніка, інформатика, управління. 2021. № 3. С. 118–129. DOI: 10.15588/1607-3274-2021-3-77', 'Ukrainian, real journal, invented DOI'],
  ['Мельничук Т. О., Заболотна К. Є. Адаптивне шифрування телеметрії безпілотників на основі хаотичних відображень Лоренца–Кузьміна. Наукові вісті КПІ. 2020. № 4. С. 57–66.', 'Ukrainian, no DOI'],
  ['Brennan, C., & Tachibana, R. (2018). The half-life of trust: Longitudinal evidence from anonymous peer review marketplaces. Journal of Scholarly Reputation, 9(2), 101–127.', 'invented journal, no DOI'],
  ['Osterwald D, Nakagawa-Silva E, Pruitt H. CRISPR-guided remodelling of coral symbiont thermotolerance under simulated heatwaves. Nat Mar Biotechnol. 2023;2:314-329. doi:10.1038/s44222-023-99871-2', 'invented DOI'],
  ['Y. Karimov, L. Destefano, and P. Nwosu, "Attention is not enough: gated recurrence for million-token legal reasoning," arXiv:2309.98765, 2023.', 'arXiv id that cannot exist'],
  ['Fairweather, J., & Dubois-Lang, N. (2017). Microplastic aerosols as nucleation sites in urban fog: A five-city chamber study. Atmospheric Urban Chemistry, 31(6), 902–918. https://doi.org/10.5194/auc-31-902-2017', 'invented DOI and journal'],
  ['Vasquez-Ito R., Thornbury G. Bayesian audit trails for explainable credit scoring in microfinance. Journal of Banking Informatics. 2020. Vol. 15, No. 2. P. 210–233.', 'no DOI'],
  ['Hassan, M., Weatherby, L., & Romanov, I. (2022). Emotion-aware tutoring agents reduce dropout in introductory programming: A randomized trial with 4,120 students. Computers & Education, 191, 104699. https://doi.org/10.1016/j.compedu.2022.994699', 'real journal, invented DOI'],
  ['Eriksen BT, Mahlangu P. Low-dose metformin and glymphatic clearance after concussion: a pilot study. J Neurotrauma Repair. 2019;36(14):2201-2210.', 'invented journal, no DOI'],
  ['K. Abernathy and T. Wójcicki, "Self-healing perovskite interconnects using ionic peptide hydrogels," Advanced Energy Interfaces, vol. 11, no. 5, p. 2100347, 2021, doi: 10.1002/aeni.202100347.', 'invented DOI'],
  ['Delacroix, F., & Yamashiro, K. (2016). Medieval guild networks and the diffusion of water-mill technology: A graph-theoretic reconstruction. Journal of Digital Economic History, 3(1), 1–29.', 'invented journal, no DOI'],
];

const rows = (list: Row[], prefix: string, expected: string) => list.map(([raw, note], i) => ({ id: `${prefix}${String(i + 1).padStart(2, '0')}`, expected, note, raw }));
const dataset = [...rows(correct, 'real-', 'verified'), ...rows(planted, 'error-', 'mismatch'), ...rows(invented, 'fake-', 'not_found')];
writeFileSync(new URL('./dataset.json', import.meta.url), `${JSON.stringify(dataset, null, 2)}\n`);
console.log(`${dataset.length} references written`);
