# Sysadmin/network cluster power for the poc1 ad test (../preregistration.md): angle A against C
# at $252 each ($12/day x 21 days), true CTRs 0.25% and 0.50%, two-sided alpha 0.05,
# 2,000 runs per cell. Needs Python 3.12+ (random.binomialvariate).
# Run: python3 sysadmin_two_arm.py > sysadmin_two_arm.out  (seeded, reproducible)
import math,random
random.seed(3)
def z(c1,n1,c2,n2):
    p=(c1+c2)/(n1+n2); se=math.sqrt(p*(1-p)*(1/n1+1/n2)); return 0 if se==0 else (c1/n1-c2/n2)/se
for cpm in [3,6,9,12]:
  for deff in [1,2,3]:
    n=int(252/cpm*1000/deff); hits=0; R=2000
    for _ in range(R):
      a=random.binomialvariate(n,.0025); c=random.binomialvariate(n,.005)
      if abs(z(c,n,a,n))>1.96 and c>a: hits+=1
    print(f"sysadmin 2-arm CPM{cpm} deff{deff} n{n} power2x={hits/R:.2f}")
